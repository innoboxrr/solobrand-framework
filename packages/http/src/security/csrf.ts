import { AppError } from '@solobrand/core';
import type { HttpContext, Middleware } from '../contracts.js';
import { readLimited } from './body-limit.js';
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
  /**
   * Form field read when the header is absent, for classic HTML forms
   * (`application/x-www-form-urlencoded` / `multipart/form-data` only; default
   * `_token`, like Laravel). `false` accepts the header only.
   */
  readonly field?: string | false;
  /** Max bytes read from a form body to find the field (default 1 MiB). Larger → 413. */
  readonly maxFormBytes?: number;
  /** Extra origins (exact) trusted for unsafe requests besides the app's own. */
  readonly trustedOrigins?: readonly string[];
  /**
   * The session cookie name(s) (default `__Host-sb_session`, the auth session's). With the
   * default `isCookieAuthenticated`, only a request carrying one of THESE is cookie-
   * authenticated (AUD-38): an analytics or preference cookie is not ambient authority.
   */
  readonly sessionCookie?: string | readonly string[];
  /**
   * Whether the request is authenticated by cookie (default: it carries a
   * `sessionCookie`). Only those need the token; the origin check always runs.
   */
  readonly isCookieAuthenticated?: (ctx: HttpContext) => boolean;
}

export const DEFAULT_SESSION_COOKIE = '__Host-sb_session';

/** The names of the cookies a `Cookie` header carries (values ignored). */
export function cookieNames(header: string | null): Set<string> {
  const names = new Set<string>();
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    const name = (at === -1 ? '' : part.slice(0, at)).trim();
    if (name !== '') names.add(name);
  }
  return names;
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

const FORM_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data'];

/**
 * The CSRF field of a form body, read from a clone (the handler can still read
 * the body) and never past `maxBytes`. Exactly one string value counts: a
 * repeated field or a file upload named like the field yields `null`.
 */
export async function readFormToken(request: Request, field: string, maxBytes: number): Promise<string | null> {
  const contentType = request.headers.get('Content-Type') ?? '';
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!FORM_TYPES.includes(mediaType) || request.body === null || request.bodyUsed) return null;
  let bytes: Uint8Array;
  try {
    bytes = await readLimited(request.clone().body, maxBytes);
  } catch (error) {
    void request.body.cancel().catch(() => undefined);
    throw error;
  }
  let values: unknown[];
  try {
    if (mediaType === 'application/x-www-form-urlencoded') {
      values = new URLSearchParams(new TextDecoder().decode(bytes)).getAll(field);
    } else {
      values = (await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData()).getAll(field);
    }
  } catch {
    return null;
  }
  return values.length === 1 && typeof values[0] === 'string' ? values[0] : null;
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
 * 3. Cookie-authenticated requests must echo the session's token in the header,
 *    or, without the header, in the `_token` field of a form body; compared in
 *    constant time. Failure = AppError('csrf_mismatch') → 419.
 */
export function csrf(options: CsrfOptions): Middleware {
  const header = options.header ?? 'X-CSRF-Token';
  const field = options.field === undefined ? '_token' : options.field;
  const maxFormBytes = options.maxFormBytes ?? 1024 * 1024;
  const trusted = new Set(options.trustedOrigins ?? []);
  const sessionCookies: readonly string[] =
    options.sessionCookie === undefined ? [DEFAULT_SESSION_COOKIE] : typeof options.sessionCookie === 'string' ? [options.sessionCookie] : options.sessionCookie;
  const isCookieAuthenticated =
    options.isCookieAuthenticated ??
    ((ctx: HttpContext) => {
      const names = cookieNames(ctx.request.headers.get('Cookie'));
      return sessionCookies.some((name) => names.has(name));
    });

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
      // The header wins when present: a wrong header is never rescued by the body.
      const fromHeader = ctx.request.headers.get(header);
      const provided =
        fromHeader !== null ? fromHeader : field === false ? null : await readFormToken(ctx.request, field, maxFormBytes);
      if (!expected || !provided || !timingSafeEqual(provided, expected)) fail('security.csrf_mismatch');
    }
    return next();
  };
}
