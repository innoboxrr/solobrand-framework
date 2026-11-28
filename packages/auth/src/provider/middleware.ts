import { AppError } from '@solobrand/core';
import { csrf, hasBearerToken, type HttpContext, type Middleware, type Principal } from '@solobrand/http';
import type { AuthConfig, AuthMiddleware } from '../contracts.js';
import { applySessionCookies } from '../sessions/index.js';
import { principalHasScope } from '../tokens/index.js';
import { authGuards, authTokens } from './tokens.js';

const PENDING_COOKIES = Symbol.for('solobrand.auth.session.cookies');

/**
 * Who is calling. A request that carries `Authorization: Bearer` is judged by
 * the token ONLY: the CSRF middleware exempts bearer requests, so a cookie on
 * the same request must never count (it would ride the exemption).
 */
export async function resolvePrincipal(ctx: HttpContext): Promise<Principal | null> {
  if (ctx.user) return ctx.user;
  const guard = ctx.container.make(hasBearerToken(ctx.request) ? authGuards.token : authGuards.session);
  return guard.authenticate(ctx);
}

const unauthenticated = (): AppError => new AppError('unauthenticated', 'auth.unauthenticated');

const auth: Middleware = async (ctx, next) => {
  const user = await resolvePrincipal(ctx);
  if (!user) throw unauthenticated();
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
  const out = applySessionCookies(ctx, res);
  ctx.locals.set(PENDING_COOKIES, []);
  return out;
};

/**
 * CSRF bound to the session: http's `csrf` with the session's token, required
 * only when the request carries a VALID session (a stale cookie on the login
 * form is not ambient authority; the origin check still runs for everyone).
 */
export function authCsrf(options: { readonly trustedOrigins?: readonly string[] } = {}): Middleware {
  return async (ctx, next) => {
    const hasSession = !hasBearerToken(ctx.request) && (await ctx.container.make(authGuards.session).authenticate(ctx)) !== null;
    const mw = csrf({
      tokens: {
        token: async (c) => {
          try {
            return await c.container.make(authTokens.sessions).csrfToken(c);
          } catch {
            return null;
          }
        },
      },
      isCookieAuthenticated: () => hasSession,
      ...(options.trustedOrigins ? { trustedOrigins: options.trustedOrigins } : {}),
    });
    return mw(ctx, next);
  };
}

/**
 * The named middleware for `createKernel({ middleware })`: auth, auth:session,
 * auth:token, verified, guest, scope:<s> for every declared scope, plus
 * `auth.cookies` and `auth.csrf` (meant for `global`).
 */
export function authMiddlewareMap(config: Pick<AuthConfig, 'tokens'>, options: { readonly trustedOrigins?: readonly string[] } = {}): Record<string, Middleware> {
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
