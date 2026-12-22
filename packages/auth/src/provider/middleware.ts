import { AppError } from '@solobrand/core';
import { TEST_PRINCIPAL_HEADER, csrf, hasBearerToken, routeKey, type HttpContext, type Middleware, type Principal, type RouteInfo } from '@solobrand/http';
import type { AuthConfig, AuthMiddleware } from '../contracts.js';
import { applySessionCookies, clearPendingSessionCookies } from '../sessions/index.js';
import { principalHasScope } from '../tokens/index.js';
import { authGuards, authTokens } from './tokens.js';


/**
 * Who is calling. A request that carries `Authorization: Bearer` is judged by
 * the token ONLY: the CSRF middleware exempts bearer requests, so a cookie on
 * the same request must never count (it would ride the exemption).
 */
export async function resolvePrincipal(ctx: HttpContext): Promise<Principal | null> {
  if (ctx.user) return ctx.user;
  if (hasBearerToken(ctx.request)) return ctx.container.make(authGuards.token).authenticate(ctx);
  const user = await ctx.container.make(authGuards.session).authenticate(ctx);
  // An actingAs() principal `via: 'token'` (test mode only): without a Bearer header the token
  // guard can return nothing but that hook principal, so the cookie rule above still holds.
  if (user === null && ctx.request.headers.has(TEST_PRINCIPAL_HEADER)) return ctx.container.make(authGuards.token).authenticate(ctx);
  return user;
}

const unauthenticated = (): AppError => new AppError('unauthenticated', 'auth.unauthenticated');

/**
 * A key (`via: 'token'`) on a route that only asks for `auth`/`verified` (P26-22-F2, SB·6): refused.
 * A key carries scopes, and a route that names none would let ANY key in, whatever it was given for
 * (a `business:read` key reading the team). A route that takes keys says so: `auth:token` or
 * `scope:<x>` (a group's included). The session is untouched. Outside a routed request (no route
 * info: a test calling the middleware alone) nothing changes.
 */
function refuseUnscopedKey(ctx: HttpContext, user: Principal): void {
  if (user.via !== 'token') return;
  const route = ctx.locals.get(routeKey) as RouteInfo | undefined;
  if (route === undefined || !Array.isArray(route.middleware)) return;
  if (route.middleware.some((m) => m === 'auth:token' || m.startsWith('scope:'))) return;
  throw new AppError('forbidden', 'auth.tokens.route_needs_scope');
}

const auth: Middleware = async (ctx, next) => {
  const user = await resolvePrincipal(ctx);
  if (!user) throw unauthenticated();
  refuseUnscopedKey(ctx, user);
  ctx.user = user;
  return next();
};

const session: Middleware = async (ctx, next) => {
  if (hasBearerToken(ctx.request)) throw unauthenticated();
  const user = ctx.user?.via === 'session' ? ctx.user : await ctx.container.make(authGuards.session).authenticate(ctx);
  if (!user) throw unauthenticated();
  ctx.user = user;
  return next();
};

const tokenOnly: Middleware = async (ctx, next) => {
  const user = ctx.user?.via === 'token' ? ctx.user : await ctx.container.make(authGuards.token).authenticate(ctx);
  if (!user) throw unauthenticated();
  ctx.user = user;
  return next();
};

const verified: Middleware = async (ctx, next) => {
  const user = await resolvePrincipal(ctx);
  if (!user) throw unauthenticated();
  refuseUnscopedKey(ctx, user);
  ctx.user = user;
  if (user.emailVerifiedAt === null) throw new AppError('forbidden', 'auth.email_not_verified');
  return next();
};

const scope = (name: string): Middleware => async (ctx, next) => {
  const user = await resolvePrincipal(ctx);
  if (!user) throw unauthenticated();
  ctx.user = user;
  if (!principalHasScope(user, name)) throw new AppError('forbidden', 'auth.tokens.missing_scope', { params: { scope: name } });
  return next();
};

const guest: Middleware = async (ctx, next) => {
  if (await resolvePrincipal(ctx)) throw new AppError('forbidden', 'auth.guest_only');
  return next();
};

export const authMiddleware: AuthMiddleware = { auth, session, token: tokenOnly, verified, scope, guest };

/**
 * Writes the Set-Cookie lines `sessions.login/logout` queued, once: it empties
 * the queue, so stacking it (global + the /auth group) never duplicates them.
 */
export const authCookies: Middleware = async (ctx, next) => {
  const res = await next();
  let out = applySessionCookies(ctx, res);
  clearPendingSessionCookies(ctx); // also drops the pending X-CSRF-Token: stacking never writes twice
  const device = ctx.locals.get(PENDING_DEVICE);
  if (typeof device === 'string') {
    out = new Response(out.body, out);
    out.headers.append('Set-Cookie', device);
    ctx.locals.delete(PENDING_DEVICE);
  }
  return out;
};

const PENDING_DEVICE = Symbol('solobrand.auth.device.cookie');

/** Queues the known-device Set-Cookie line; `auth.cookies` writes it after the session's. */
export function queueDeviceCookie(ctx: HttpContext, line: string): void {
  ctx.locals.set(PENDING_DEVICE, line);
}

/**
 * CSRF bound to the session: http's `csrf` with the session's token, required
 * only when the request carries a VALID session (a stale cookie on the login
 * form is not ambient authority; the origin check still runs for everyone).
 */
export function authCsrf(options: { readonly trustedOrigins?: readonly string[] } = {}): Middleware {
  return async (ctx, next) => {
    // A live COOKIE session (its CSRF token exists), not "the session guard found someone":
    // the actingAs() test hook is a header, not ambient authority, and must not count here.
    let expected: string | null = null;
    if (!hasBearerToken(ctx.request)) {
      try {
        expected = await ctx.container.make(authTokens.sessions).csrfToken(ctx);
      } catch {
        expected = null;
      }
    }
    const mw = csrf({
      tokens: { token: () => expected },
      isCookieAuthenticated: () => expected !== null,
      ...(options.trustedOrigins ? { trustedOrigins: options.trustedOrigins } : {}),
    });
    return mw(ctx, next);
  };
}

export interface AuthKernelOptions {
  /** Extra exact origins `auth.csrf` trusts for unsafe requests. */
  readonly trustedOrigins?: readonly string[];
}

/**
 * The full named-middleware map, for an app that opts out of the
 * KernelRegistry (`createAuthProvider(config, {}, { kernel: false })`) and
 * wires `createKernel({ middleware })` by hand. `scope:<s>` only for declared scopes.
 */
export function authMiddlewareTable(config: Pick<AuthConfig, 'tokens'>, options: AuthKernelOptions = {}): Record<string, Middleware> {
  const map: Record<string, Middleware> = {
    auth,
    'auth:session': session,
    'auth:token': tokenOnly,
    verified,
    guest,
    'auth.cookies': authCookies,
    'auth.csrf': authCsrf(options),
  };
  for (const s of config.tokens.scopes) map[`scope:${s}`] = scope(s);
  return map;
}

/**
 * @deprecated The auth provider registers its middleware in the http
 * KernelRegistry; passing this map too would name them twice. Returns `{}` so
 * existing `{ ...authMiddlewareMap(config) }` spreads keep working. Opting out
 * of the registry? Use `authMiddlewareTable`.
 */
export function authMiddlewareMap(_config?: Pick<AuthConfig, 'tokens'>, _options?: AuthKernelOptions): Record<string, Middleware> {
  return {};
}

/** `auth:<guard>` for the registry's factory: only `session` and `token` exist. */
export function authGuardMiddleware(guard: string): Middleware {
  if (guard === 'session') return session;
  if (guard === 'token') return tokenOnly;
  throw new AppError('internal', 'errors.middleware_unknown', { params: { middleware: `auth:${guard}` } });
}
