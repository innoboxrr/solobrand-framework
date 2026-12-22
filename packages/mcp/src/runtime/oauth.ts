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
 *   GET|POST /auth/oauth/connections                    the person's connections, to end them
 *
 * All of them answer 404 while the door is off, or when the app declares no API scopes
 * (`auth.api_tokens`). Under `/auth/` on purpose: that prefix always reaches the Worker.
 *
 * What the person is asked is the truth: under each scope, the actions it would open TO THEM (the
 * same runner decides), and where the access is sent. The connection can do less than the person,
 * never more: every call still goes through every gate.
 */
import { createActionRunner, deriveContext, localeOfRequest, type ActionLocale, type RegisteredAction, type ScreenRunnerOptions } from '@solobrand/actions';
import {
  authGuards,
  authTokens,
  ipBucket,
  isLoopback,
  isPkceChallenge,
  OAUTH_GRANT_DAYS,
  OAuthServer,
  parseRedirectUri,
  requestTranslator,
  signIn,
  Throttle,
  timingSafeEqual,
  type OAuthCheck,
  type OAuthClient,
  type OAuthErrorCode,
  type OAuthResult,
  type OAuthTokens,
} from '@solobrand/auth';
import { AppError } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { readLimited, type HttpContext, type Principal } from '@solobrand/http';
import { connectionsPage, consentPage, messagePage, returnPage, signInPage, type ConsentScope, type TextKey } from './oauth-pages.js';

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
const MAX_FORM = 16 * 1024;
const MAX_STATE = 2048;

export interface McpOAuthOptions {
  /** Exact https hosts, besides Claude's and loopback, that a connection may be handed to. */
  readonly redirectHosts?: readonly string[];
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
  readonly redirectHosts: readonly string[];
  runnerOptions(ctx: HttpContext): ScreenRunnerOptions;
  /** Whether the door is on for anyone. */
  on(ctx: HttpContext): Promise<boolean>;
  /** Whether it is on for this person. */
  admits(ctx: HttpContext, user: Principal): Promise<boolean>;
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
    return new OAuthServer({ db: ctx.container.make(dbTokens.database), clock: ctx.app.clock, scopes: scopes(ctx), redirectHosts: door.redirectHosts });
  }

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

  /** The person signed in on this browser. A bearer on the same request never counts. */
  async function person(ctx: HttpContext): Promise<Principal | null> {
    const user = await ctx.container.make(authGuards.session).authenticate(ctx);
    return user !== null && user.via === 'session' ? user : null;
  }

  /** What each scope would open to this person through the door, decided by the runner itself. */
  async function openedBy(ctx: HttpContext, user: Principal, candidates: readonly string[], locale: ActionLocale): Promise<ConsentScope[]> {
    // As the connection will be: a key with that one scope, not the session that is looking.
    const as = deriveContext(ctx, { method: 'POST' });
    const runner = createActionRunner<HttpContext>({ ...door.runnerOptions(ctx), actions: door.offered });
    const out: ConsentScope[] = [];
    for (const scope of candidates) {
      as.user = { ...user, via: 'token', scopes: [scope] };
      const seen = await runner.available({ principal: { kind: 'user', id: user.id, scopes: [scope], via: { kind: 'app' } }, surface: 'mcp', context: as });
      const actions = seen.filter((d) => d.who.scope === scope).map((d) => ({ label: d.label[locale], confirms: d.risk === 'confirm' }));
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

  /** Where this page's forms post: itself, with the same request. */
  const here = (ctx: HttpContext): string => `${ctx.url.pathname}${ctx.url.search}`;
  const again = (ctx: HttpContext, to = here(ctx)): Response => new Response(null, { status: 303, headers: { Location: to, ...NO_STORE } });

  /**
   * The form of one of our own pages, or the refusal: it must come from this origin (every browser
   * sends `Origin` with a POST) and, once signed in, carry the session's CSRF token. The app's
   * global CSRF check says the same; this does not depend on it being there.
   */
  async function ownForm(ctx: HttpContext, locale: ActionLocale, user: Principal | null): Promise<URLSearchParams | Response> {
    if (ctx.request.headers.get('Origin') !== ctx.url.origin) return messagePage(ctx, locale, 403, 'foreign');
    const raw = isForm(ctx) ? await bodyText(ctx) : null;
    if (raw === null) return messagePage(ctx, locale, 400, 'expired');
    const form = new URLSearchParams(raw);
    if (user !== null) {
      const given = once(form, '_token');
      const expected = await ctx.container.make(authTokens.sessions).csrfToken(ctx);
      if (typeof given !== 'string' || !timingSafeEqual(given, expected)) return messagePage(ctx, locale, 403, 'expired');
    }
    return form;
  }

  /** Signs in from our page: the login route's own throttles, rotation and cookies. */
  async function login(ctx: HttpContext, locale: ActionLocale, form: URLSearchParams, page: { title: TextKey; lead: TextKey }): Promise<Response> {
    const email = form.get('email') ?? '';
    try {
      await signIn(ctx, email, form.get('password') ?? '');
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return signInPage(ctx, locale, { app: door.name, action: here(ctx), ...page, email, error: requestTranslator(ctx).t(error.messageKey, error.params), status: error.code === 'rate_limited' ? 429 : 401 });
    }
    return again(ctx);
  }

  async function authorize(ctx: HttpContext, locale: ActionLocale, offered: readonly string[]): Promise<Response> {
    const request = await authorizeRequest(ctx, locale, offered);
    if (request instanceof Response) return request;
    const signin = { title: 'connect', lead: 'signin_lead' } as const;
    const user = await person(ctx);
    let form: URLSearchParams | null = null;
    if (ctx.request.method === 'POST') {
      const own = await ownForm(ctx, locale, user);
      if (own instanceof Response) return own;
      form = own;
    }
    if (user === null) {
      if (form?.get('decision') === 'login') return login(ctx, locale, form, signin);
      return signInPage(ctx, locale, { app: door.name, action: here(ctx), ...signin });
    }
    const decision = form?.get('decision') ?? null;
    if (decision === 'login') return again(ctx);
    if (decision === 'switch') {
      await ctx.container.make(authTokens.sessions).logout(ctx);
      return again(ctx);
    }
    if (decision === 'deny') return returnPage(ctx, locale, door.name, answer(ctx, request, { error: 'access_denied', error_description: 'The person did not allow it.' }));

    if (!(await door.admits(ctx, user))) return messagePage(ctx, locale, 403, 'not_for_you');
    if (ctx.container.make(authTokens.config).verification.required && user.emailVerifiedAt === null) return messagePage(ctx, locale, 403, 'verify');
    const opened = await openedBy(ctx, user, request.asked ?? offered, locale);
    if (opened.length === 0) return messagePage(ctx, locale, 403, 'nothing');

    let error: TextKey | undefined;
    if (decision === 'allow') {
      const ticked = new Set(form?.getAll('scope') ?? []);
      const granted = opened.map((o) => o.scope).filter((s) => ticked.has(s));
      if (granted.length > 0) {
        const code = await server(ctx).authorize({ client: request.client, redirectUri: request.redirectUri, challenge: request.challenge, resource: request.resource, scopes: granted, subject: { kind: 'user', id: user.id } });
        ctx.app.logger.info('mcp oauth connected', { userId: user.id, client: request.client.id, scopes: granted });
        return returnPage(ctx, locale, door.name, answer(ctx, request, { code }));
      }
      error = 'pick';
    }
    return consentPage(ctx, locale, {
      app: door.name,
      action: here(ctx),
      csrf: await ctx.container.make(authTokens.sessions).csrfToken(ctx),
      client: request.client.name,
      redirect: request.redirect,
      loopback: isLoopback(request.redirect),
      email: user.email,
      scopes: opened,
      connectionsUrl: OAUTH_PATHS.connections,
      until: new Date(ctx.app.clock.now().getTime() + OAUTH_GRANT_DAYS * 86_400_000),
      ...(error !== undefined ? { error } : {}),
    });
  }

  async function connections(ctx: HttpContext, locale: ActionLocale): Promise<Response> {
    const signin = { title: 'connections', lead: 'signin_connections' } as const;
    const user = await person(ctx);
    let done = false;
    if (ctx.request.method === 'POST') {
      const form = await ownForm(ctx, locale, user);
      if (form instanceof Response) return form;
      if (user === null) return form.get('decision') === 'login' ? login(ctx, locale, form, signin) : again(ctx);
      const id = Number(form.get('connection'));
      if (form.get('decision') === 'disconnect' && Number.isSafeInteger(id)) done = await server(ctx).disconnect({ kind: 'user', id: user.id }, id);
    }
    if (user === null) return signInPage(ctx, locale, { app: door.name, action: here(ctx), ...signin });
    return connectionsPage(ctx, locale, {
      app: door.name,
      action: OAUTH_PATHS.connections,
      csrf: await ctx.container.make(authTokens.sessions).csrfToken(ctx),
      email: user.email,
      done,
      connections: await server(ctx).connections({ kind: 'user', id: user.id }),
    });
  }

  return {
    async authenticate(ctx, presented) {
      const origin = originOf(ctx);
      if (origin === null || scopes(ctx).length === 0) return { ok: false, stale: false };
      return server(ctx).authenticate(presented, resourceOf(origin));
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
