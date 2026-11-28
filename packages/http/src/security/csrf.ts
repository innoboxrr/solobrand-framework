import { AppError } from '@solobrand/core';
import type { HttpContext, Middleware } from '../contracts.js';
import { SAFE_METHODS, randomToken, timingSafeEqual } from './util.js';

/**
 * Where the CSRF middleware reads the token bound to the current session.
 * The session sub-front implements it (the token lives server-side with the
 * session row and is handed to the SPA, which echoes it in `X-CSRF-Token`).
 * Return `null` when the request has no session.
 */
export interface CsrfTokenSource {
  token(ctx: HttpContext): Promise<string | null> | string | null;
}

export interface CsrfOptions {
  readonly tokens: CsrfTokenSource;
  /** Header carrying the token (default `X-CSRF-Token`). */
  readonly header?: string;
  /** Extra origins (exact) trusted for unsafe requests besides the app's own. */
  readonly trustedOrigins?: readonly string[];
  /**
   * Whether the request is authenticated by cookie (default: it carries a
   * `Cookie` header). Only those need the token; the origin check always runs.
   */
  readonly isCookieAuthenticated?: (ctx: HttpContext) => boolean;
}

/** A fresh CSRF token (256 random bits, base64url) for a new session. */
export function generateCsrfToken(): string {
  return randomToken(32);
}

const BEARER = /^Bearer[ \t]+[A-Za-z0-9\-._~+/]+=*[ \t]*$/i;

/** `Authorization: Bearer <token>` — schemes are case-insensitive (RFC 9110). */
export function hasBearerToken(request: Request): boolean {
  const value = request.headers.get('Authorization');
  return value !== null && BEARER.test(value);
}

function fail(key: 'security.csrf_mismatch' | 'security.csrf_origin'): never {
  throw new AppError('csrf_mismatch', key);
}

/**
 * CSRF protection for unsafe methods (everything but GET/HEAD/OPTIONS):
 * 1. Bearer-token requests are exempt: a browser cannot attach that header
 *    cross-site without a CORS preflight the API would refuse. The auth guard
 *    must then authenticate by the token, never by a cookie on the same request.
 * 2. Origin check: `Sec-Fetch-Site` cross-site/same-site, or an `Origin` that is
 *    neither the app's nor trusted (including `null`), is refused.
 * 3. Cookie-authenticated requests must echo the session's token in the header;
 *    compared in constant time. Failure = AppError('csrf_mismatch') → 419.
 */
export function csrf(options: CsrfOptions): Middleware {
  const header = options.header ?? 'X-CSRF-Token';
  const trusted = new Set(options.trustedOrigins ?? []);
  const isCookieAuthenticated = options.isCookieAuthenticated ?? ((ctx: HttpContext) => ctx.request.headers.has('Cookie'));

  return async (ctx, next) => {
    if (SAFE_METHODS.has(ctx.request.method.toUpperCase())) return next();
    if (hasBearerToken(ctx.request)) return next();

    const own = ctx.url.origin;
    const origin = ctx.request.headers.get('Origin');
    const site = ctx.request.headers.get('Sec-Fetch-Site')?.toLowerCase() ?? null;
    const originTrusted = origin !== null && origin !== 'null' && (origin === own || trusted.has(origin));

    if (origin !== null && !originTrusted) fail('security.csrf_origin');
    if (site !== null && site !== 'same-origin' && site !== 'none' && !originTrusted) fail('security.csrf_origin');

    if (isCookieAuthenticated(ctx)) {
      const expected = await options.tokens.token(ctx);
      const provided = ctx.request.headers.get(header);
      if (!expected || !provided || !timingSafeEqual(provided, expected)) fail('security.csrf_mismatch');
    }
    return next();
  };
}
