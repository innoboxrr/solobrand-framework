/**
 * OAuth 2.1 for the app's own MCP (P26-22-F2, piece 1): the HTTP side of `@solobrand/auth`'s
 * `OAuthServer`, following the MCP authorization specification. The app is its own authorization
 * server over its own login; a person connects their Claude without copying a key.
 *
 *   GET  /.well-known/oauth-protected-resource{,/mcp}   RFC 9728
 *   GET  /.well-known/oauth-authorization-server        RFC 8414
 *   POST /auth/oauth/register                           RFC 7591, public clients only
 *   GET|POST /auth/oauth/authorize                      sign-in and consent (PKCE S256 mandatory)
 *   POST /auth/oauth/token                              code → tokens; rotating refresh
 *   POST /auth/oauth/revoke                             RFC 7009
 *   GET|POST /auth/oauth/connections                    the person's connections, to end them; and what their
 *                                                       assistants left for them to approve (`?approval=<id>`)
 *
 * All of them answer 404 while the door is off, or when the app declares no API scopes
 * (`auth.api_tokens`). Under `/auth/` on purpose: that prefix always reaches the Worker.
 *
 * What the person is asked is the truth: under each scope, the actions it would open TO THEM (the
 * same runner decides), and where the access is sent. The connection can do less than the person,
 * never more: every call still goes through every gate.
 */
import { canonicalJson, createActionRunner, deriveContext, localeOfRequest, mayNeedApproval, principalKey, type ActionDeclaration, type ActionLocale, type ActionPrincipal, type PendingApproval, type RegisteredAction, type ScreenRunnerOptions } from '@solobrand/actions';
import {
  authGuards,
  authTokens,
  ipBucket,
  oauthBuyersToken,
  isLoopback,
  isPkceChallenge,
  OAUTH_GRANT_DAYS,
  OAuthServer,
  parseRedirectUri,
  requestTranslator,
  signIn,
  Throttle,
  timingSafeEqual,
  type OAuthBuyers,
  type OAuthCheck,
  type OAuthClient,
  type OAuthErrorCode,
  type OAuthResult,
  type OAuthSubject,
  type OAuthTokens,
  type RedirectHost,
} from '@solobrand/auth';
import { AppError } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { readLimited, type HttpContext, type Principal } from '@solobrand/http';
import { approvalPage, decidedPage, connectionsPage, consentPage, linkSentPage, messagePage, returnPage, signInPage, text, type ConsentScope, type TextKey } from './oauth-pages.js';

export const OAUTH_PATHS = Object.freeze({
  server: '/.well-known/oauth-authorization-server',
  resource: '/.well-known/oauth-protected-resource',
  authorize: '/auth/oauth/authorize',
  token: '/auth/oauth/token',
  register: '/auth/oauth/register',
  revoke: '/auth/oauth/revoke',
  connections: '/auth/oauth/connections',
});

/** Registrations per address in ten minutes (Claude registers from few addresses, one per person who connects). */
export const OAUTH_REGISTRATIONS = 60;
const REGISTRATION_WINDOW = 600;
/** Sign-in links mailed from our page in 15 minutes: to one address, and asked from one source. */
const LINKS_PER_ADDRESS = 5;
const LINKS_PER_SOURCE = 20;
const LINK_WINDOW = 900;
/** Whose session decides, when this browser has both: chosen by the person on our page. */
const AS = 'as';
/** On the connections page: which request the person is deciding. */
const APPROVAL = 'approval';
const MAX_FORM = 16 * 1024;
const MAX_STATE = 2048;

/** Where a person decides on what a key asked for: on the page every app already serves for its connections. */
export const approvalUrl = (origin: string, id: string, as: 'user' | 'buyer'): string => `${origin}${OAUTH_PATHS.connections}?${APPROVAL}=${encodeURIComponent(id)}&${AS}=${as}`;

export interface McpOAuthOptions {
  /**
   * Exact https hosts, besides Claude's, ChatGPT's (its two callback paths) and loopback, that a connection may be
   * handed to. A bare name trusts every path of it; `{ host, paths }` only those paths (RegExps anchored `^\/…$`).
   */
  readonly redirectHosts?: readonly RedirectHost[];
}

export interface McpOAuth {
  /** Every OAuth route of the app points here. */
  handle(ctx: HttpContext): Promise<Response>;
}

/** What the door lends its authorization server: the same catalog, switch, audience and limits. */
export interface McpOAuthDoor {
  readonly name: string;
  readonly endpoint: string;
  readonly offered: readonly RegisteredAction<HttpContext>[];
  readonly redirectHosts: readonly RedirectHost[];
  runnerOptions(ctx: HttpContext): ScreenRunnerOptions;
  /** Whether the door is on for anyone. */
  on(ctx: HttpContext): Promise<boolean>;
  /** Whether it is on for this person; null: a buyer. */
  admits(ctx: HttpContext, user: Principal | null): Promise<boolean>;
  /** Counts one failure of this address; true past the limit. */
  failed(ctx: HttpContext): Promise<boolean>;
}

export interface McpOAuthGate extends McpOAuth {
  /** Checks an access token presented at the MCP endpoint. */
  authenticate(ctx: HttpContext, token: string): Promise<OAuthCheck>;
  /** The parameters of the door's `WWW-Authenticate`, or null when OAuth is not available. */
  challenge(ctx: HttpContext): string | null;
}

const NO_STORE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' } as const;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...NO_STORE, ...headers } });
const absent = (): Response => json({ error: { code: 'not_found' } }, 404);
const oauthError = (error: OAuthErrorCode | 'temporarily_unavailable' | 'server_error', description: string, status = error === 'invalid_client' ? 401 : 400, headers: Record<string, string> = {}): Response =>
  json({ error, error_description: description }, status, headers);

/** This origin when OAuth may run on it: https, or plain http on the developer's own computer. */
function originOf(ctx: HttpContext): string | null {
  return ctx.url.protocol === 'https:' || isLoopback(ctx.url) ? ctx.url.origin : null;
}

/** The body as text, up to `max` bytes; null past it or when it is not UTF-8. */
async function bodyText(ctx: HttpContext, max = MAX_FORM): Promise<string | null> {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await readLimited(ctx.request.body, max));
  } catch {
    return null;
  }
}

const isForm = (ctx: HttpContext): boolean => (ctx.request.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() === 'application/x-www-form-urlencoded';

/** Each parameter once: a repeated one is an attack or a bug, never a choice of ours (RFC 6749 §3.1). */
function once(params: URLSearchParams, name: string): string | undefined | null {
  const all = params.getAll(name);
  return all.length > 1 ? null : all[0];
}

/** Who is looking at the page: an app's user, or one of its buyers. */
interface Person {
  readonly subject: OAuthSubject;
  readonly email: string;
  /** The user's session; null for a buyer. */
  readonly user: Principal | null;
}

interface AuthorizeRequest {
  readonly client: OAuthClient;
  readonly redirectUri: string;
  readonly redirect: URL;
  readonly challenge: string;
  readonly resource: string;
  /** null: the client asked for nothing in particular. */
  readonly asked: readonly string[] | null;
  readonly state: string | undefined;
}

export function createMcpOAuth(door: McpOAuthDoor): McpOAuthGate {
  /** The scopes the app declares that at least one action of the door needs. */
  function scopes(ctx: HttpContext): readonly string[] {
    if (!ctx.container.has(authTokens.config)) return [];
    const { tokens } = ctx.container.make(authTokens.config);
    if (!tokens.enabled) return [];
    const needed = new Set(door.offered.map((a) => a.declaration.who.scope));
    return tokens.scopes.filter((s) => s !== '*' && needed.has(s));
  }

  const resourceOf = (origin: string): string => `${origin}${door.endpoint}`;

  function server(ctx: HttpContext): OAuthServer {
    const buyers = buyersOf(ctx);
    return new OAuthServer({ db: ctx.container.make(dbTokens.database), clock: ctx.app.clock, scopes: scopes(ctx), redirectHosts: door.redirectHosts, ...(buyers !== null ? { findBuyer: (id) => buyers.find(ctx, id) } : {}) });
  }

  /** The app's buyers, when it has them (`@solobrand/buyers`). */
  const buyersOf = (ctx: HttpContext): OAuthBuyers | null => (ctx.container.has(oauthBuyersToken) ? ctx.container.make(oauthBuyersToken) : null);

  // ── metadata ───────────────────────────────────────────────────────────

  function serverMetadata(origin: string, offered: readonly string[]): Response {
    return json({
      issuer: origin,
      authorization_endpoint: `${origin}${OAUTH_PATHS.authorize}`,
      token_endpoint: `${origin}${OAUTH_PATHS.token}`,
      registration_endpoint: `${origin}${OAUTH_PATHS.register}`,
      revocation_endpoint: `${origin}${OAUTH_PATHS.revoke}`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: offered,
      authorization_response_iss_parameter_supported: true,
    });
  }

  function resourceMetadata(origin: string, offered: readonly string[]): Response {
    return json({ resource: resourceOf(origin), authorization_servers: [origin], scopes_supported: offered, bearer_methods_supported: ['header'], resource_name: door.name });
  }

  // ── registration, token, revocation ────────────────────────────────────

  async function register(ctx: HttpContext): Promise<Response> {
    const throttle = new Throttle(ctx.container.make(dbTokens.database), ctx.app.clock, { maxAttempts: OAUTH_REGISTRATIONS, decaySeconds: REGISTRATION_WINDOW });
    const key = await Throttle.key('mcp-oauth-register', ctx.ip === null ? null : ipBucket(ctx.ip));
    if ((await throttle.hit(key)) > OAUTH_REGISTRATIONS) return oauthError('temporarily_unavailable', 'Too many registrations: try again later.', 429, { 'Retry-After': String(await throttle.availableIn(key)) });
    const raw = await bodyText(ctx);
    let metadata: unknown;
    try {
      metadata = raw === null ? null : JSON.parse(raw);
    } catch {
      metadata = null;
    }
    const registered = await server(ctx).register(metadata);
    if (!registered.ok) return oauthError(registered.error, registered.description);
    const c = registered.value;
    const type = (metadata as { application_type?: unknown }).application_type;
    return json(
      {
        client_id: c.id,
        client_id_issued_at: Math.floor(c.createdAt.getTime() / 1000),
        client_name: c.name,
        redirect_uris: c.redirectUris,
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        ...(type === 'native' || type === 'web' ? { application_type: type } : {}),
      },
      201,
    );
  }

  /** The form of a token or revocation request, with nothing repeated; or the refusal. */
  async function formOf(ctx: HttpContext): Promise<URLSearchParams | Response> {
    if (!isForm(ctx)) return oauthError('invalid_request', 'The body must be application/x-www-form-urlencoded.');
    const raw = await bodyText(ctx);
    if (raw === null) return oauthError('invalid_request', 'The body is too large or not UTF-8.', 413);
    const form = new URLSearchParams(raw);
    for (const name of new Set(form.keys())) if (form.getAll(name).length > 1) return oauthError('invalid_request', 'A parameter is repeated.');
    return form;
  }

  async function refusal(ctx: HttpContext, result: Extract<OAuthResult<unknown>, { ok: false }>): Promise<Response> {
    if (await door.failed(ctx)) return oauthError('temporarily_unavailable', 'Too many failed requests: try again later.', 429, { 'Retry-After': '60' });
    return oauthError(result.error, result.description);
  }

  async function token(ctx: HttpContext): Promise<Response> {
    const form = await formOf(ctx);
    if (form instanceof Response) return form;
    const get = (name: string): string | undefined => form.get(name) ?? undefined;
    const asked = get('resource');
    const target = resourceOf(ctx.url.origin);
    // The canonical URI may come with a trailing slash; anything else is another resource.
    const resource = asked === `${target}/` ? target : asked;
    const oauth = server(ctx);
    let result: OAuthResult<OAuthTokens>;
    switch (get('grant_type')) {
      case 'authorization_code':
        result = await oauth.exchange({ code: get('code'), clientId: get('client_id'), verifier: get('code_verifier'), redirectUri: get('redirect_uri'), resource });
        break;
      case 'refresh_token':
        result = await oauth.refresh({ refreshToken: get('refresh_token'), clientId: get('client_id'), scope: get('scope'), resource });
        break;
      default:
        return oauthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token.');
    }
    if (!result.ok) return refusal(ctx, result);
    const t = result.value;
    return json({ access_token: t.accessToken, token_type: 'Bearer', expires_in: t.expiresIn, refresh_token: t.refreshToken, scope: t.scopes.join(' ') });
  }

  async function revoke(ctx: HttpContext): Promise<Response> {
    const form = await formOf(ctx);
    if (form instanceof Response) return form;
    const result = await server(ctx).revoke({ token: form.get('token') ?? undefined, clientId: form.get('client_id') ?? undefined });
    return result.ok ? new Response(null, { status: 200, headers: NO_STORE }) : refusal(ctx, result);
  }

  // ── the person: sign-in and consent ────────────────────────────────────

  /** The user's session on this browser. A bearer on the same request never counts. */
  async function session(ctx: HttpContext): Promise<Principal | null> {
    const user = await ctx.container.make(authGuards.session).authenticate(ctx);
    return user !== null && user.via === 'session' ? user : null;
  }

  /** Who decides on this page: the session `as` names, else the user's, else the buyer's. */
  async function person(ctx: HttpContext, user: Principal | null): Promise<Person | null> {
    const as = ctx.query.get(AS);
    if (user !== null && as !== 'buyer') return { subject: { kind: 'user', id: user.id }, email: user.email, user };
    if (as === 'user') return null;
    const buyer = (await buyersOf(ctx)?.current(ctx)) ?? null;
    return buyer === null ? null : { subject: { kind: 'buyer', id: buyer.id }, email: buyer.email, user: null };
  }

  /** What each scope would open to this person through the door, decided by the runner itself. */
  async function openedBy(ctx: HttpContext, who: Person, candidates: readonly string[], locale: ActionLocale): Promise<ConsentScope[]> {
    // As the connection will be: a key with that one scope, not the session that is looking.
    const as = deriveContext(ctx, { method: 'POST' });
    const runner = createActionRunner<HttpContext>({ ...door.runnerOptions(ctx), actions: door.offered });
    const out: ConsentScope[] = [];
    for (const scope of candidates) {
      as.user = who.user === null ? null : { ...who.user, via: 'token', scopes: [scope] };
      const seen = await runner.available({ principal: { ...who.subject, scopes: [scope], via: { kind: 'app' } }, surface: 'mcp', context: as });
      const actions = seen.filter((d) => d.who.scope === scope).map((d) => ({ label: d.label[locale], confirms: mayNeedApproval(d) }));
      if (actions.length > 0) out.push({ scope, actions });
    }
    return out;
  }

  /** The client's answer: its registered URI, plus ours (`iss`: RFC 9207, so it knows who answered). */
  function answer(ctx: HttpContext, request: Pick<AuthorizeRequest, 'redirect' | 'state'>, params: Readonly<Record<string, string>>): string {
    const url = new URL(request.redirect.href);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    if (request.state !== undefined) url.searchParams.set('state', request.state);
    url.searchParams.set('iss', ctx.url.origin);
    return url.href;
  }

  /** The request in the URL, checked; or the answer. Only a registered URI is ever redirected to. */
  async function authorizeRequest(ctx: HttpContext, locale: ActionLocale, offered: readonly string[]): Promise<AuthorizeRequest | Response> {
    const q = ctx.query;
    const oauth = server(ctx);
    const client = await oauth.client(once(q, 'client_id'));
    if (client === null) return messagePage(ctx, locale, 400, 'bad_client');
    const redirectUri = once(q, 'redirect_uri');
    const redirect = typeof redirectUri === 'string' && oauth.mayRedirect(client, redirectUri) ? parseRedirectUri(redirectUri, oauth.redirectHosts) : null;
    if (redirect === null || typeof redirectUri !== 'string') return messagePage(ctx, locale, 400, 'bad_redirect');

    const state = once(q, 'state') ?? undefined;
    const refuse = (error: string, description: string): Response =>
      new Response(null, { status: 302, headers: { Location: answer(ctx, { redirect, state: state !== undefined && state.length <= MAX_STATE ? state : undefined }, { error, error_description: description }), ...NO_STORE } });
    for (const name of new Set(q.keys())) if (q.getAll(name).length > 1) return refuse('invalid_request', 'A parameter is repeated.');
    if (state !== undefined && state.length > MAX_STATE) return refuse('invalid_request', 'state is too long.');
    if (q.get('response_type') !== 'code') return refuse('unsupported_response_type', 'response_type must be code.');
    const challenge = q.get('code_challenge') ?? '';
    if (q.get('code_challenge_method') !== 'S256' || !isPkceChallenge(challenge)) return refuse('invalid_request', 'PKCE is required: code_challenge with code_challenge_method=S256.');
    const resource = resourceOf(ctx.url.origin);
    const target = q.get('resource');
    if (target !== null && target !== resource && target !== `${resource}/`) return refuse('invalid_target', 'This server only authorizes its own MCP endpoint.');
    const wanted = (q.get('scope') ?? '').split(/ +/).filter((s) => s !== '');
    // A scope we do not have (`offline_access`…) is left out, not a reason to refuse the rest.
    const asked = wanted.length === 0 ? null : offered.filter((s) => wanted.includes(s));
    if (asked !== null && asked.length === 0) return refuse('invalid_scope', 'None of the requested scopes exists here.');
    return { client, redirectUri, redirect, challenge, resource, asked, state };
  }

  /** This same page with the same request, optionally as one of the two kinds of person, and deciding another request or none. */
  function here(ctx: HttpContext, as?: 'user' | 'buyer', deciding?: string | null): string {
    const url = new URL(ctx.url.href);
    if (deciding === null) url.searchParams.delete(APPROVAL);
    else if (deciding !== undefined) url.searchParams.set(APPROVAL, deciding);
    if (as !== undefined) url.searchParams.set(AS, as);
    return `${url.pathname}${url.search}`;
  }
  const again = (ctx: HttpContext, as?: 'user' | 'buyer'): Response => new Response(null, { status: 303, headers: { Location: here(ctx, as), ...NO_STORE } });

  /**
   * The form of one of our own pages, or the refusal: it must come from this origin (every browser
   * sends `Origin` with a POST) and carry the CSRF token of each session it could act with. The app's
   * global CSRF check says part of it; this does not depend on it being there.
   */
  async function ownForm(ctx: HttpContext, locale: ActionLocale, user: Principal | null, who: Person | null): Promise<URLSearchParams | Response> {
    if (ctx.request.headers.get('Origin') !== ctx.url.origin) return messagePage(ctx, locale, 403, 'foreign');
    const raw = isForm(ctx) ? await bodyText(ctx) : null;
    if (raw === null) return messagePage(ctx, locale, 400, 'expired');
    const form = new URLSearchParams(raw);
    const { _token: userToken, _buyer: buyerToken } = await csrfOf(ctx, user, who);
    for (const [name, expected] of [['_token', userToken], ['_buyer', buyerToken]] as const) {
      if (expected === undefined) continue;
      const given = once(form, name);
      if (expected === '' || typeof given !== 'string' || !timingSafeEqual(given, expected)) return messagePage(ctx, locale, 403, 'expired');
    }
    return form;
  }

  /** The hidden fields every form of ours carries. An empty value never matches (fails closed). */
  async function csrfOf(ctx: HttpContext, user: Principal | null, who: Person | null): Promise<{ readonly _token?: string; readonly _buyer?: string }> {
    return {
      ...(user !== null ? { _token: await ctx.container.make(authTokens.sessions).csrfToken(ctx) } : {}),
      ...(who?.subject.kind === 'buyer' ? { _buyer: (await buyersOf(ctx)?.csrf(ctx)) ?? '' } : {}),
    };
  }

  type SignIn = { readonly title: TextKey; readonly lead: TextKey };

  async function signInAs(ctx: HttpContext, locale: ActionLocale, texts: SignIn, user: Principal | null, extra: { readonly email?: string; readonly error?: string; readonly status?: number } = {}): Promise<Response> {
    const buyers = buyersOf(ctx);
    const as = ctx.query.get(AS);
    // Buyers are customers: their door is offered only while it is open to them.
    const ways = buyers !== null && as !== 'user' && (await door.admits(ctx, null)) ? await buyers.ways(ctx) : { google: false, email: false };
    return signInPage(ctx, locale, {
      app: door.name,
      action: here(ctx),
      ...texts,
      hidden: await csrfOf(ctx, user, null),
      user: as !== 'buyer' || !(ways.google || ways.email),
      google: buyers !== null && ways.google ? buyers.googleUrl(here(ctx, 'buyer')) : null,
      link: ways.email,
      ...extra,
    });
  }

  /** What the sign-in page's buttons do; null when the form is none of them. */
  async function signInDecision(ctx: HttpContext, locale: ActionLocale, form: URLSearchParams, texts: SignIn, user: Principal | null): Promise<Response | null> {
    const email = form.get('email') ?? '';
    if (form.get('decision') === 'login' && user === null) {
      try {
        await signIn(ctx, email, form.get('password') ?? '');
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        return signInAs(ctx, locale, texts, null, { email, error: requestTranslator(ctx).t(error.messageKey, error.params), status: error.code === 'rate_limited' ? 429 : 401 });
      }
      return again(ctx, 'user');
    }
    if (form.get('decision') === 'link') {
      const buyers = buyersOf(ctx);
      if (buyers === null || !(await door.admits(ctx, null))) return messagePage(ctx, locale, 403, 'not_for_you');
      const throttle = new Throttle(ctx.container.make(dbTokens.database), ctx.app.clock, { maxAttempts: LINKS_PER_SOURCE, decaySeconds: LINK_WINDOW });
      if ((await throttle.hit(await Throttle.key('mcp-oauth-link-ip', ctx.ip === null ? null : ipBucket(ctx.ip)))) > LINKS_PER_SOURCE) return messagePage(ctx, locale, 429, 'too_many');
      // Past the address's own cap nothing more is mailed, and the page looks the same: it must not say who asked before.
      const toMail = (await throttle.hit(await Throttle.key('mcp-oauth-link-to', email.trim().toLowerCase()))) <= LINKS_PER_ADDRESS;
      const cookies = toMail ? await buyers.sendLink(ctx, email, here(ctx, 'buyer')) : [];
      if (cookies === null) return signInAs(ctx, locale, texts, user, { email, error: text(locale, 'link_failed'), status: 422 });
      const sent = linkSentPage(ctx, locale);
      for (const line of cookies) sent.headers.append('Set-Cookie', line);
      return sent;
    }
    return null;
  }

  /** Signs this person out of this browser and starts the page again, for anyone. */
  async function switchAccount(ctx: HttpContext, who: Person): Promise<Response> {
    const url = new URL(ctx.url.href);
    url.searchParams.delete(AS);
    const res = new Response(null, { status: 303, headers: { Location: `${url.pathname}${url.search}`, ...NO_STORE } });
    if (who.subject.kind === 'user') await ctx.container.make(authTokens.sessions).logout(ctx);
    else res.headers.append('Set-Cookie', (await buyersOf(ctx)?.signOut(ctx)) ?? '');
    return res;
  }

  /** The other session open on this browser, to decide as that person instead. */
  async function otherAccount(ctx: HttpContext, user: Principal | null, who: Person): Promise<{ readonly email: string; readonly url: string } | null> {
    if (who.subject.kind === 'buyer') return user === null ? null : { email: user.email, url: here(ctx, 'user') };
    const buyer = (await buyersOf(ctx)?.current(ctx)) ?? null;
    return buyer === null || !(await door.admits(ctx, null)) ? null : { email: buyer.email, url: here(ctx, 'buyer') };
  }

  async function authorize(ctx: HttpContext, locale: ActionLocale, offered: readonly string[]): Promise<Response> {
    const request = await authorizeRequest(ctx, locale, offered);
    if (request instanceof Response) return request;
    const texts = { title: 'connect', lead: 'signin_lead' } as const;
    const user = await session(ctx);
    const who = await person(ctx, user);
    let form: URLSearchParams | null = null;
    if (ctx.request.method === 'POST') {
      const own = await ownForm(ctx, locale, user, who);
      if (own instanceof Response) return own;
      form = own;
    }
    if (who === null) return (form !== null ? await signInDecision(ctx, locale, form, texts, user) : null) ?? signInAs(ctx, locale, texts, user);
    const decision = form?.get('decision') ?? null;
    if (decision === 'login' || decision === 'link') return again(ctx);
    if (decision === 'switch') return switchAccount(ctx, who);
    if (decision === 'deny') return returnPage(ctx, locale, door.name, answer(ctx, request, { error: 'access_denied', error_description: 'The person did not allow it.' }));

    if (!(await door.admits(ctx, who.user))) return messagePage(ctx, locale, 403, 'not_for_you');
    // A buyer's address was proven by how they signed in; a user's only when the app asked for it.
    if (who.user !== null && ctx.container.make(authTokens.config).verification.required && who.user.emailVerifiedAt === null) return messagePage(ctx, locale, 403, 'verify');
    const opened = await openedBy(ctx, who, request.asked ?? offered, locale);
    if (opened.length === 0) return messagePage(ctx, locale, 403, 'nothing');

    let error: TextKey | undefined;
    if (decision === 'allow') {
      const ticked = new Set(form?.getAll('scope') ?? []);
      const granted = opened.map((o) => o.scope).filter((s) => ticked.has(s));
      if (granted.length > 0) {
        const code = await server(ctx).authorize({ client: request.client, redirectUri: request.redirectUri, challenge: request.challenge, resource: request.resource, scopes: granted, subject: who.subject });
        ctx.app.logger.info('mcp oauth connected', { [who.subject.kind === 'user' ? 'userId' : 'buyerId']: who.subject.id, client: request.client.id, scopes: granted });
        return returnPage(ctx, locale, door.name, answer(ctx, request, { code }));
      }
      error = 'pick';
    }
    return consentPage(ctx, locale, {
      app: door.name,
      action: here(ctx, who.subject.kind),
      hidden: await csrfOf(ctx, user, who),
      client: request.client.name,
      redirect: request.redirect,
      loopback: isLoopback(request.redirect),
      email: who.email,
      other: await otherAccount(ctx, user, who),
      scopes: opened,
      connectionsUrl: `${OAUTH_PATHS.connections}?${AS}=${who.subject.kind}`,
      until: new Date(ctx.app.clock.now().getTime() + OAUTH_GRANT_DAYS * 86_400_000),
      ...(error !== undefined ? { error } : {}),
    });
  }

  /** The person of the session as the runner names them: a key's principal is the same person. */
  const asSession = (who: Person): ActionPrincipal => ({ ...who.subject, scopes: '*', via: { kind: 'app' } });

  const declarationOf = (id: string): ActionDeclaration | null => door.offered.find((a) => a.declaration.id === id)?.declaration ?? null;

  /** The name the person (a token) or the application (a connection) gave the key that asks. */
  async function keyName(ctx: HttpContext, who: Person, key: string): Promise<string> {
    const [kind, id] = key.split(':');
    if (kind === 'oauth') return (await server(ctx).connections(who.subject)).find((c) => String(c.id) === id)?.client ?? '';
    if (kind === 'token' && who.user !== null) return (await ctx.container.make(authTokens.tokens).list(who.user.id)).find((t) => String(t.id) === id)?.name ?? '';
    return '';
  }

  /**
   * The row a request is about, as this person sees it now: what the app's own reading action of that
   * same record answers them. null when the app has none, or it does not answer.
   */
  async function recordOf(ctx: HttpContext, who: Person, asked: PendingApproval, decl: ActionDeclaration): Promise<unknown> {
    if (asked.record === null || decl.record === null) return null;
    const reads = door.offered.find(({ declaration: d }) => d.kind === 'read' && d.record === decl.record && d.plugin === decl.plugin && d.credits === 'none' && d.surfaces.includes('ui') && Object.keys(d.input).length === 0);
    if (reads === undefined) return null;
    const as = deriveContext(ctx, { method: 'GET' });
    as.user = who.user;
    await buyersOf(ctx)?.assume(ctx, who.subject.kind === 'buyer' ? who.subject.id : null);
    const runner = createActionRunner<HttpContext>({ ...door.runnerOptions(ctx), actions: [reads] });
    const result = await runner.run(reads.declaration.id, { id: asked.record }, { principal: asSession(who), surface: 'ui', context: as });
    return result.ok ? (result.data ?? null) : null;
  }

  /** The request the address names, for the person of this session and nobody else. */
  async function approval(ctx: HttpContext, locale: ActionLocale, id: string, user: Principal | null, who: Person, form: URLSearchParams | null): Promise<Response> {
    const { approvals, audit, onError } = door.runnerOptions(ctx);
    const now = ctx.app.clock.now();
    const principal = principalKey(asSession(who));
    const asked = (await approvals?.find(id, principal, now)) ?? null;
    const decl = asked === null ? null : declarationOf(asked.action);
    if (approvals === undefined || asked === null || decl === null) return decidedPage(ctx, locale, 'gone', here(ctx, who.subject.kind, null));

    const decision = form?.get('decision') ?? null;
    if (decision === 'approve' || decision === 'decline') {
      const yes = decision === 'approve';
      // The form names what was on the page: never another request than the one the person read.
      if (form?.get(APPROVAL) !== id || !(await approvals.decide(id, principal, yes, now))) return decidedPage(ctx, locale, 'gone', here(ctx, who.subject.kind, null));
      try {
        await audit?.record({ action: asked.action, principal, surface: 'ui', via: { kind: 'app', approval: { id, by: principal, key: asked.key } }, input: asked.input, output: null, status: 200, code: yes ? 'approved' : 'declined', previous: null, at: now });
      } catch (error) {
        onError?.(error, asked.action);
      }
      return decidedPage(ctx, locale, yes ? 'approved' : 'declined', here(ctx, who.subject.kind, null));
    }

    const page = {
      app: door.name,
      action: here(ctx, who.subject.kind),
      hidden: { ...(await csrfOf(ctx, user, who)), [APPROVAL]: id },
      email: who.email,
      other: await otherAccount(ctx, user, who),
      label: decl.label[locale],
      reason: asked.reason,
      key: await keyName(ctx, who, asked.key),
      record: asked.record,
      input: asked.input,
      // An action with no preview of its own only repeats the data.
      preview: canonicalJson(asked.preview) === canonicalJson({ action: asked.action, input: asked.input }) ? null : asked.preview,
      expiresAt: asked.expiresAt,
    };
    // Last: it reads as this person, whoever else is signed in on this browser.
    return approvalPage(ctx, locale, { ...page, current: await recordOf(ctx, who, asked, decl) });
  }

  async function connections(ctx: HttpContext, locale: ActionLocale): Promise<Response> {
    const deciding = once(ctx.query, APPROVAL);
    if (deciding === null) return messagePage(ctx, locale, 400, 'expired');
    const texts = deciding === undefined ? ({ title: 'connections', lead: 'signin_connections' } as const) : ({ title: 'approvals', lead: 'signin_approval' } as const);
    const user = await session(ctx);
    const who = await person(ctx, user);
    let form: URLSearchParams | null = null;
    if (ctx.request.method === 'POST') {
      const own = await ownForm(ctx, locale, user, who);
      if (own instanceof Response) return own;
      form = own;
    }
    if (who === null) return (form !== null ? await signInDecision(ctx, locale, form, texts, user) : null) ?? signInAs(ctx, locale, texts, user);
    if (deciding !== undefined) return form?.get('decision') === 'login' || form?.get('decision') === 'link' ? again(ctx) : approval(ctx, locale, deciding, user, who, form);
    let done = false;
    const id = Number(form?.get('connection') ?? 0);
    if (form?.get('decision') === 'disconnect' && Number.isSafeInteger(id)) done = await server(ctx).disconnect(who.subject, id);
    return connectionsPage(ctx, locale, {
      app: door.name,
      action: here(ctx, who.subject.kind),
      hidden: await csrfOf(ctx, user, who),
      email: who.email,
      other: await otherAccount(ctx, user, who),
      done,
      connections: await server(ctx).connections(who.subject),
      waiting: ((await door.runnerOptions(ctx).approvals?.pending(principalKey(asSession(who)), ctx.app.clock.now())) ?? []).flatMap((a) => {
        const decl = declarationOf(a.action);
        return decl === null ? [] : [{ label: decl.label[locale], askedAt: a.askedAt, url: here(ctx, who.subject.kind, a.id) }];
      }),
    });
  }

  return {
    async authenticate(ctx, presented) {
      const origin = originOf(ctx);
      if (origin === null || scopes(ctx).length === 0) return { ok: false, stale: false };
      const check = await server(ctx).authenticate(presented, resourceOf(origin));
      // The request is this connection's person and nobody else: a buyer cookie beside it never counts.
      const buyers = buyersOf(ctx);
      if (check.ok && buyers !== null) await buyers.assume(ctx, check.access.subject.kind === 'buyer' ? check.access.subject.id : null);
      return check;
    },

    challenge(ctx) {
      const origin = originOf(ctx);
      const offered = scopes(ctx);
      return origin === null || offered.length === 0 ? null : `resource_metadata="${origin}${OAUTH_PATHS.resource}${door.endpoint}", scope="${offered.join(' ')}"`;
    },

    async handle(ctx) {
      const origin = originOf(ctx);
      const offered = scopes(ctx);
      if (origin === null || offered.length === 0 || !(await door.on(ctx))) return absent();
      const path = ctx.url.pathname;
      const post = ctx.request.method === 'POST';
      const get = ctx.request.method === 'GET' || ctx.request.method === 'HEAD';
      const locale = localeOfRequest(ctx.request);
      if (get && path === OAUTH_PATHS.server) return serverMetadata(origin, offered);
      if (get && (path === OAUTH_PATHS.resource || path === `${OAUTH_PATHS.resource}${door.endpoint}`)) return resourceMetadata(origin, offered);
      if (post && path === OAUTH_PATHS.register) return register(ctx);
      if (post && path === OAUTH_PATHS.token) return token(ctx);
      if (post && path === OAUTH_PATHS.revoke) return revoke(ctx);
      if ((get || post) && path === OAUTH_PATHS.authorize) return authorize(ctx, locale, offered);
      if ((get || post) && path === OAUTH_PATHS.connections) return connections(ctx, locale);
      return absent();
    },
  };
}
