/**
 * The /auth routes, one FormRequest each (rules + authorize + handle).
 *
 * No enumeration: register, forgot-password and email/resend answer the SAME
 * status and body whatever the address; register, forgot-password and resend
 * mail after the response (`waitUntil`), so their timing says nothing either.
 *
 * Per source (AUD-24): register, forgot-password, reset-password and the
 * verification resend count one request per IP (/64 for IPv6) BEFORE any
 * hashing or mailing, and answer 429 past `maxAttempts × FLOW_BUDGET_FACTOR`.
 */
import { AppError, type AppErrorShape, type Translator } from '@solobrand/core';
import type { User } from '../contracts.js';
import { dbTokens } from '@solobrand/db';
import { FormRequest, hasBearerToken, respond, type HttpContext } from '@solobrand/http';
import type { RuleSet } from '@solobrand/validation';
import { DEVICE_TTL_DAYS, DatabaseAccountService, appUrlMissing, appUrlServes, limitAccountFlow, toUser, type AccountFlow } from '../accounts/service.js';
import { isEmail, normalizeEmail } from '../accounts/email.js';
import { passwordProblems } from '../accounts/policy.js';
import { formatMessageKey } from '@solobrand/validation';
import { CSRF_HEADER, readCookie } from '../sessions/index.js';

/** The known-device cookie (OWASP device cookies): exempts its browser from the account-wide login counter. */
export const DEVICE_COOKIE = '__Host-sb_device';
import { queueDeviceCookie, resolvePrincipal } from './middleware.js';
import { authTokens } from './tokens.js';

const LOCALES = ['es', 'en'] as const;

/** The request's translator (Accept-Language among es/en, else the app's). */
export function requestTranslator(ctx: HttpContext): Translator {
  const header = ctx.request.headers.get('accept-language');
  if (header) {
    for (const part of header.split(',')) {
      const primary = part.split(';')[0]?.trim().split('-')[0]?.toLowerCase();
      const locale = LOCALES.find((l) => l === primary);
      if (locale) return ctx.app.i18n.withLocale(locale);
    }
  }
  return ctx.app.i18n;
}

const message = (ctx: HttpContext, key: string): string => requestTranslator(ctx).t(key);

function raise(error: AppErrorShape): never {
  if (error instanceof AppError) throw error;
  const extra: { params?: Record<string, string | number>; errors?: Record<string, readonly string[]> } = {};
  if (error.params) extra.params = { ...error.params };
  if (error.errors) extra.errors = { ...error.errors };
  throw new AppError(error.code, error.messageKey, extra);
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Runs after the response when the runtime allows it; errors are logged, never shown. */
function later(ctx: HttpContext, work: Promise<unknown>): void {
  const guarded = work.catch((e: unknown) => ctx.app.logger.error('auth.deferred_failed', { error: e instanceof Error ? e.message : String(e) }));
  ctx.execution.waitUntil(guarded);
}

/** AUD-24: one request of `flow` from this client's address, counted before any work; 429 past the budget. */
async function limitFlow(ctx: HttpContext, flow: AccountFlow): Promise<void> {
  const limited = await limitAccountFlow(
    { db: ctx.container.make(dbTokens.database), clock: ctx.app.clock, config: ctx.container.make(authTokens.config) },
    flow,
    ctx.ip,
  );
  if (!limited.ok) raise(limited.error);
}

const EMAIL_RULES = 'required|string|email|max:255';
const PASSWORD_RULES = 'required|string|max:1024';

// ── account ────────────────────────────────────────────────────────────

export class RegisterRequest extends FormRequest {
  override readonly status = 202;
  override authorize(): boolean {
    return true;
  }
  override rules(): RuleSet {
    return { name: 'nullable|string|max:255', email: EMAIL_RULES, password: PASSWORD_RULES };
  }
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    const config = ctx.container.make(authTokens.config);
    // app.json `auth.registration`: only `open` (or absent) lets anyone sign up. Checked first,
    // so a closed app never hashes, writes or mails.
    if ((config.registration ?? 'open') !== 'open') throw new AppError('forbidden', 'auth.registration_closed');
    await limitFlow(ctx, 'register');
    const email = normalizeEmail(str(input.email));
    // Checks that do not depend on whether the address exists answer at once.
    if (!isEmail(email)) throw new AppError('validation_failed', 'errors.validation_failed', { errors: { email: ['auth.email_invalid'] } });
    const problems = passwordProblems(input.password, config, email);
    if (problems.length > 0) {
      throw new AppError('validation_failed', 'errors.validation_failed', { errors: { password: problems.map((p) => formatMessageKey(p.key, p.params)) } });
    }
    const name = str(input.name);
    const accounts = ctx.container.make(authTokens.accounts);
    const fields = { email, password: str(input.password), ...(name ? { name } : {}) };
    // The mail goes out after the response, whichever branch (AUD-30).
    const result =
      accounts instanceof DatabaseAccountService ? await accounts.registerDeferred(fields, (work) => later(ctx, work())) : await accounts.register(fields);
    // A taken address answers exactly like a new one; its owner gets a mail instead.
    if (!result.ok && result.error.code !== 'conflict') raise(result.error);
    return respond(null, 202, { message: message(ctx, 'auth.register.check_email') });
  }
}

export class LoginRequest extends FormRequest {
  override authorize(): boolean {
    return true;
  }
  override rules(): RuleSet {
    return { email: 'required|string|max:255', password: PASSWORD_RULES };
  }
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    const user = await signIn(ctx, str(input.email), str(input.password));
    return respond({ user }, 200, { message: message(ctx, 'auth.login.ok') });
  }
}

/**
 * E-mail and password → a session, the same from the login route and from the OAuth sign-in page:
 * the same throttles, the same rotation, the same known-device cookie. Throws on a refusal.
 * `auth.cookies` writes the rotated session cookie and the new X-CSRF-Token.
 */
export async function signIn(ctx: HttpContext, email: string, password: string): Promise<User> {
  const accounts = ctx.container.make(authTokens.accounts);
  const known = accounts instanceof DatabaseAccountService;
  const device = readCookie(ctx.request.headers.get('Cookie'), DEVICE_COOKIE);
  const result = known ? await accounts.attemptFrom(email, password, ctx.ip, device) : await accounts.attempt(email, password, ctx.ip);
  if (!result.ok) raise(result.error);
  await ctx.container.make(authTokens.sessions).login(ctx, result.value);
  if (known) {
    // Known-device cookie (SEC-011): rotated on every login, opaque, only its digest stored.
    // Bound to the credential this login verified, not to a re-read (AUD-23).
    const next = await accounts.trustDevice(result.value, device);
    // Queued, not set: `auth.cookies` writes it AFTER the session cookie, so a client that keeps
    // only the first Set-Cookie still gets the session.
    queueDeviceCookie(ctx, `${DEVICE_COOKIE}=${next}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${DEVICE_TTL_DAYS * 86_400}`);
  }
  return result.value;
}

export class LogoutRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user?.via === 'session';
  }
  async handle(ctx: HttpContext): Promise<Response> {
    await ctx.container.make(authTokens.sessions).logout(ctx);
    return respond(null, 200, { message: message(ctx, 'auth.logout.ok') });
  }
}

export class LogoutAllRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    // A person signed in, never an API token (AUD-28): a leaked token must not sign its owner out everywhere.
    return ctx.user?.via === 'session';
  }
  async handle(ctx: HttpContext): Promise<Response> {
    const user = ctx.user as NonNullable<HttpContext['user']>;
    const sessions = ctx.container.make(authTokens.sessions);
    await sessions.logoutEverywhere(user.id);
    await sessions.logout(ctx);
    return respond(null, 200, { message: message(ctx, 'auth.logout_all.ok') });
  }
}

export class ForgotPasswordRequest extends FormRequest {
  override readonly status = 202;
  override authorize(): boolean {
    return true;
  }
  override rules(): RuleSet {
    return { email: EMAIL_RULES };
  }
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    await limitFlow(ctx, 'forgot-password');
    // A deployed app whose APP_URL never arrived would mail a localhost link: fail clearly instead.
    // Depends only on configuration, never on the address, so it says nothing about who has an account.
    const appUrl = ctx.container.make(authTokens.config).appUrl;
    if (!appUrlServes(appUrl, ctx.request.url)) {
      ctx.app.logger.error('auth.app_url_missing', { appUrl, flow: 'forgot-password' });
      throw appUrlMissing();
    }
    later(ctx, ctx.container.make(authTokens.accounts).requestPasswordReset(str(input.email), ctx.request.url));
    return respond(null, 202, { message: message(ctx, 'auth.forgot.sent') });
  }
}

export class ResetPasswordRequest extends FormRequest {
  override authorize(): boolean {
    return true;
  }
  override rules(): RuleSet {
    return { token: 'required|string|max:256', password: `${PASSWORD_RULES}|confirmed` };
  }
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    await limitFlow(ctx, 'reset-password');
    const result = await ctx.container.make(authTokens.accounts).resetPassword(str(input.token), str(input.password));
    if (!result.ok) raise(result.error);
    return respond(null, 200, { message: message(ctx, 'auth.reset.ok') });
  }
}

export class ChangePasswordRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user?.via === 'session';
  }
  override rules(): RuleSet {
    return { current_password: PASSWORD_RULES, password: `${PASSWORD_RULES}|confirmed` };
  }
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    const user = ctx.user as NonNullable<HttpContext['user']>;
    const result = await ctx.container.make(authTokens.accounts).changePassword(user.id, str(input.current_password), str(input.password));
    if (!result.ok) raise(result.error);
    // Every session was closed; this one starts again, rotated.
    const row = await loadUser(ctx, user.id);
    await ctx.container.make(authTokens.sessions).login(ctx, row);
    return respond(null, 200, { message: message(ctx, 'auth.password.changed') });
  }
}

// ── e-mail verification ────────────────────────────────────────────────

export class VerifyEmailRequest extends FormRequest {
  /** Signed in with a session (the route's `auth:session` too): a guest never verifies an account. */
  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null && ctx.user.via === 'session';
  }
  override rules(): RuleSet {
    return { token: 'required|string|max:256' };
  }
  /**
   * The token must belong to the signed-in account (SB·7.22). Another account's link, or a service
   * that cannot tell whose link it is, is refused like an unknown token: nothing is spent and
   * nothing says whether the token exists.
   */
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    const accounts = ctx.container.make(authTokens.accounts);
    const signedIn = await resolvePrincipal(ctx);
    if (signedIn === null || !(accounts instanceof DatabaseAccountService)) {
      throw new AppError('validation_failed', 'errors.validation_failed', { errors: { token: ['auth.token_invalid'] } });
    }
    const result = await accounts.verifyEmailFor(str(input.token), signedIn.id);
    if (!result.ok) raise(result.error);
    return respond({ user: result.value }, 200, { message: message(ctx, 'auth.verify.ok') });
  }
}

export class ResendVerificationRequest extends FormRequest {
  override readonly status = 202;
  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null;
  }
  async handle(ctx: HttpContext): Promise<Response> {
    await limitFlow(ctx, 'verification-resend');
    const user = ctx.user as NonNullable<HttpContext['user']>;
    later(ctx, ctx.container.make(authTokens.accounts).sendVerification(user.id));
    return respond(null, 202, { message: message(ctx, 'auth.verify.sent') });
  }
}

// ── who am I, CSRF ─────────────────────────────────────────────────────

async function loadUser(ctx: HttpContext, id: number) {
  const row = await ctx.container
    .make(dbTokens.database)
    .first<{ id: number; email: string; name: string | null; password_hash: string; email_verified_at: string | null; created_at: string }>(
      'SELECT id, email, name, email_verified_at, created_at FROM users WHERE id = ?',
      [id],
    );
  if (!row) throw new AppError('unauthenticated', 'auth.unauthenticated');
  return toUser(row);
}

export class MeRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null;
  }
  async handle(ctx: HttpContext) {
    const principal = ctx.user as NonNullable<HttpContext['user']>;
    return { user: await loadUser(ctx, principal.id), via: principal.via, scopes: principal.scopes };
  }
}

/**
 * `GET /auth/session`: who is signed in, for a page that may be public. Like `/auth/me`, but a
 * guest is an answer, not an error: `200 { user: null, via: null, scopes: [] }` (the React kit
 * loads it on every page; a 401 there left a red error in every visitor's console). A Bearer
 * token that does not authenticate is still a 401: a credential was presented and it is wrong.
 * `/auth/me` keeps its 401 for guests (apps and their tests rely on it).
 */
export class SessionStateRequest extends FormRequest {
  override authorize(): boolean {
    return true;
  }
  async handle(ctx: HttpContext) {
    const principal = await resolvePrincipal(ctx);
    if (!principal) {
      if (hasBearerToken(ctx.request)) throw new AppError('unauthenticated', 'auth.unauthenticated');
      return { user: null, via: null, scopes: [] };
    }
    ctx.user = principal;
    return { user: await loadUser(ctx, principal.id), via: principal.via, scopes: principal.scopes };
  }
}

export class CsrfRequest extends FormRequest {
  override authorize(): boolean {
    return true;
  }
  async handle(ctx: HttpContext): Promise<Response> {
    let csrfToken: string;
    try {
      csrfToken = await ctx.container.make(authTokens.sessions).csrfToken(ctx);
    } catch (e) {
      // A guest has no session, so no token: 204 and no header, never a 401 (public forms ask
      // before their first POST; a red 401 in every visitor's console is noise, and it is no error).
      if (e instanceof AppError && e.code === 'unauthenticated') return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
      throw e;
    }
    const res = respond({ csrfToken });
    res.headers.set(CSRF_HEADER, csrfToken);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }
}

// ── API tokens ─────────────────────────────────────────────────────────

export class ListTokensRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user?.via === 'session';
  }
  async handle(ctx: HttpContext) {
    return ctx.container.make(authTokens.tokens).list((ctx.user as NonNullable<HttpContext['user']>).id);
  }
}

export class CreateTokenRequest extends FormRequest {
  override readonly status = 201;
  override authorize(ctx: HttpContext): boolean {
    // A token never mints tokens: only a signed-in person does.
    return ctx.user?.via === 'session';
  }
  override rules(): RuleSet {
    return { name: 'required|string|max:100', scopes: 'required|array', ttl_days: 'nullable|integer|min:1|max:3650' };
  }
  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Response> {
    const scopes = input.scopes;
    if (!Array.isArray(scopes) || !scopes.every((s): s is string => typeof s === 'string')) {
      throw new AppError('validation_failed', 'errors.validation_failed', { errors: { scopes: ['auth.tokens.scope_invalid'] } });
    }
    const ttl = typeof input.ttl_days === 'number' ? input.ttl_days : undefined;
    const user = ctx.user as NonNullable<HttpContext['user']>;
    const issued = await ctx.container.make(authTokens.tokens).issue(user.id, str(input.name), scopes, ttl);
    if (!issued.ok) raise(issued.error);
    const res = respond(
      { id: issued.value.id, token: issued.value.plainText, scopes: issued.value.scopes, expiresAt: issued.value.expiresAt },
      201,
      { message: message(ctx, 'auth.tokens.created') },
    );
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }
}

export class RevokeTokenRequest extends FormRequest {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user?.via === 'session';
  }
  async handle(ctx: HttpContext): Promise<Response> {
    const id = Number(ctx.params.id);
    const user = ctx.user as NonNullable<HttpContext['user']>;
    const revoked = Number.isSafeInteger(id) && (await ctx.container.make(authTokens.tokens).revoke(user.id, id));
    // Someone else's token and a missing one answer the same.
    if (!revoked) throw new AppError('not_found', 'auth.tokens.not_found');
    return respond(null, 200, { message: message(ctx, 'auth.tokens.revoked') });
  }
}
