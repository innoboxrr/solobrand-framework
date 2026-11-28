import { AppError } from '@solobrand/core';
import type { Middleware, Principal } from '@solobrand/http';
import type { Guard } from '../contracts.js';

/**
 * `auth:token`: the request must carry a valid bearer token; sets `ctx.user`
 * to the token principal (a session user does not count). 401 otherwise.
 */
export function tokenAuthMiddleware(guard: Guard): Middleware {
  return async (ctx, next) => {
    const principal = await guard.authenticate(ctx);
    if (principal === null) throw new AppError('unauthenticated', 'auth.tokens.unauthenticated');
    ctx.user = principal;
    return next();
  };
}

/** True when the principal may act with `scope`. A session carries every scope. */
export function principalHasScope(principal: Principal, scope: string): boolean {
  if (principal.scopes === '*') return true;
  return principal.scopes.includes(scope) || principal.scopes.includes('*');
}

/**
 * `scope:<name>`: runs after an auth middleware. 401 without a user, 403 when
 * the token lacks the scope. A session principal passes (it carries all).
 */
export function scopeMiddleware(scope: string): Middleware {
  return async (ctx, next) => {
    const user = ctx.user;
    if (user === null) throw new AppError('unauthenticated', 'auth.tokens.unauthenticated');
    if (!principalHasScope(user, scope)) throw new AppError('forbidden', 'auth.tokens.missing_scope', { params: { scope } });
    return next();
  };
}
