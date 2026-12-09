import type { HttpContext, Middleware } from '../contracts.js';
import { base64url, mutable } from './util.js';

const NONCE = Symbol.for('solobrand.http.cspNonce');
/** Placeholder replaced by the request's nonce in any CSP source list. */
export const NONCE_SOURCE = "'nonce'";

export type CspDirectives = Readonly<Record<string, readonly string[]>>;

export interface HstsOptions {
  readonly maxAge?: number;
  /**
   * Bind every subdomain to https too. Default false: an app also answers on a client's own domain
   * (`hildeyasociados.com`), and this would bind all of that client's subdomains for `maxAge`.
   */
  readonly includeSubDomains?: boolean;
  /** Host suffixes the platform owns (`solobrand.site`): includeSubDomains there only, never on a client's domain. */
  readonly includeSubDomainsFor?: readonly string[];
  readonly preload?: boolean;
}

export interface SecureHeadersOptions {
  /**
   * Directives merged over the defaults (a directive given here replaces the
   * default one). Use `NONCE_SOURCE` ("'nonce'") where the request nonce goes.
   * `false` sends no CSP (not recommended).
   */
  readonly csp?: CspDirectives | false;
  /** Default: 2 years, without includeSubDomains or preload (see HstsOptions). `false` disables. */
  readonly hsts?: HstsOptions | false;
  readonly referrerPolicy?: string;
  /** Feature → allowlist; empty list = `()` (denied to everyone). */
  readonly permissionsPolicy?: Readonly<Record<string, readonly string[]>>;
  readonly crossOriginOpenerPolicy?: 'same-origin' | 'same-origin-allow-popups' | 'unsafe-none';
}

export const DEFAULT_CSP: CspDirectives = {
  'default-src': ["'self'"],
  'script-src': ["'self'", NONCE_SOURCE, "'strict-dynamic'"],
  'style-src': ["'self'", NONCE_SOURCE],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
};

export const DEFAULT_PERMISSIONS_POLICY: Readonly<Record<string, readonly string[]>> = {
  camera: [],
  microphone: [],
  geolocation: [],
  payment: [],
  usb: [],
  'interest-cohort': [],
};

/**
 * The CSP nonce of this request (one per request, 128 random bits). Put it in
 * `<script nonce>` / `<style nonce>`; `secureHeaders()` adds it to the CSP.
 */
export function cspNonce(ctx: HttpContext): string {
  const existing = ctx.locals.get(NONCE);
  if (typeof existing === 'string') return existing;
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const nonce = base64url(bytes);
  ctx.locals.set(NONCE, nonce);
  return nonce;
}

const DIRECTIVE_NAME = /^[a-z][a-z0-9-]*$/;
// A source may not contain ';' or ',' (directive/policy separators) or control chars.
const UNSAFE_SOURCE = /[;,\r\n\u0000-\u001f]/;

export function buildCsp(directives: CspDirectives, nonce: string): string {
  const parts: string[] = [];
  for (const [name, sources] of Object.entries(directives)) {
    if (!DIRECTIVE_NAME.test(name)) throw new TypeError(`Invalid CSP directive name: ${name}`);
    const values = sources.map((s) => {
      if (UNSAFE_SOURCE.test(s)) throw new TypeError(`Invalid CSP source in ${name}`);
      return s === NONCE_SOURCE ? `'nonce-${nonce}'` : s;
    });
    parts.push(values.length ? `${name} ${values.join(' ')}` : name);
  }
  return parts.join('; ');
}

function buildPermissionsPolicy(policy: Readonly<Record<string, readonly string[]>>): string {
  return Object.entries(policy)
    .map(([feature, allow]) => `${feature}=(${allow.join(' ')})`)
    .join(', ');
}

/**
 * Secure response headers. Headers a handler already set (e.g. a per-route
 * CSP) are kept, except `X-Content-Type-Options`, which is always `nosniff`.
 */
export function secureHeaders(options: SecureHeadersOptions = {}): Middleware {
  const csp = options.csp === false ? false : { ...DEFAULT_CSP, ...(options.csp ?? {}) };
  // Validate once at boot: a bad directive is a deploy error, not a 500 per request.
  if (csp) buildCsp(csp, 'validation');
  const hsts = options.hsts === false ? false : { maxAge: 63072000, includeSubDomains: false, preload: false, includeSubDomainsFor: [] as readonly string[], ...(options.hsts ?? {}) };
  const suffixes = hsts ? hsts.includeSubDomainsFor.map((s) => s.toLowerCase().replace(/^\./, '')) : [];
  const hstsValue = (host: string): string | null => {
    if (!hsts) return null;
    const h = host.toLowerCase();
    const sub = hsts.includeSubDomains || suffixes.some((s) => h === s || h.endsWith(`.${s}`));
    return `max-age=${Math.max(0, Math.floor(hsts.maxAge))}${sub ? '; includeSubDomains' : ''}${hsts.preload ? '; preload' : ''}`;
  };
  const permissions = buildPermissionsPolicy(options.permissionsPolicy ?? DEFAULT_PERMISSIONS_POLICY);
  const referrer = options.referrerPolicy ?? 'strict-origin-when-cross-origin';
  const coop = options.crossOriginOpenerPolicy ?? 'same-origin';

  return async (ctx, next) => {
    const nonce = cspNonce(ctx);
    const response = mutable(await next());
    if (response.status === 101) return response;
    const h = response.headers;
    const setDefault = (name: string, value: string): void => {
      if (!h.has(name)) h.set(name, value);
    };
    if (csp) setDefault('Content-Security-Policy', buildCsp(csp, nonce));
    const sts = hstsValue(ctx.url.hostname);
    if (sts !== null) setDefault('Strict-Transport-Security', sts);
    h.set('X-Content-Type-Options', 'nosniff');
    setDefault('X-Frame-Options', 'DENY');
    setDefault('Referrer-Policy', referrer);
    if (permissions) setDefault('Permissions-Policy', permissions);
    setDefault('Cross-Origin-Opener-Policy', coop);
    setDefault('Cross-Origin-Resource-Policy', 'same-origin');
    setDefault('X-DNS-Prefetch-Control', 'off');
    h.delete('X-Powered-By');
    h.delete('Server');
    return response;
  };
}
