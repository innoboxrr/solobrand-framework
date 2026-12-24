/**
 * Security headers for the HTML pages the Worker serves (the SPA's index.html from `env.ASSETS`,
 * with or without a rewritten head). `web/public/_headers` does not apply to them, and the kernel's
 * `secureHeaders` only does when the page goes through the kernel — so each app wrote its own, and
 * they diverged (one app sent none). One policy, the kernel's own:
 *
 *   const pages = createPageSecurity({ extensions: { frames: ['https://www.google.com'] }, framedBySelf: ['/preview/'] });
 *   return pages.apply(await env.ASSETS.fetch(request), request);           // outside the kernel
 *   return pages.apply(res, ctx.request, cspNonce(ctx));                     // inside it: the same nonce
 *
 * The CSP is `DEFAULT_CSP` (nonce + 'strict-dynamic'): the built page's own `<script src>` and
 * stylesheet / modulepreload `<link href>` (same origin) get the request's nonce written in, so Vite's
 * SPA runs and every chunk it imports is trusted through 'strict-dynamic'. Inline scripts and styles
 * never get it: apply this to the response from `env.ASSETS` BEFORE writing a head from data, and
 * give anything the app writes itself (JSON-LD needs none) the same nonce explicitly. The other headers are `secureHeaders`' defaults. Extensions add exact https
 * origins to one directive each; `framedBySelf` lists path prefixes that the app's own pages may
 * frame (the editor's preview): `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN` there.
 */
import { DEFAULT_CSP, DEFAULT_PERMISSIONS_POLICY, buildCsp, type CspDirectives } from './headers.js';
import { base64url } from './util.js';

/**
 * Sources added to one directive each. Every entry is an exact https origin, never a wildcard; some
 * directives take a little more (checked at creation):
 *   images, media  also the scheme `https:` (any https host: an agency's own tile server)
 *   connect        also exact `wss://` origins (a voice agent's socket)
 *   scripts        also https URL path prefixes ending in `/` (`https://cdn.jsdelivr.net/npm/`) and
 *                  `blob:`; with 'strict-dynamic' modern browsers ignore both and trust what the
 *                  page's nonced scripts load, so they only matter to old ones
 *   workers        `worker-src` ('self' plus these): https origins and `blob:` (audio worklets)
 */
export interface PageExtensions {
  readonly frames?: readonly string[];
  readonly images?: readonly string[];
  readonly media?: readonly string[];
  readonly connect?: readonly string[];
  readonly scripts?: readonly string[];
  readonly styles?: readonly string[];
  readonly fonts?: readonly string[];
  readonly workers?: readonly string[];
}

/** Features the page may use (merged over the defaults, which deny them): `self` or exact https origins. */
export type PagePermissions = Readonly<Record<string, readonly string[]>>;

export interface PageSecurityOptions {
  readonly extensions?: PageExtensions;
  /**
   * Permissions-Policy features the page may use, e.g. `{ microphone: ['self'] }` for a voice agent.
   * Several kinds of page (the public site with voice, the panel without): one `createPageSecurity`
   * each, chosen by path in the app.
   */
  readonly permissions?: PagePermissions;
  /**
   * `style-src 'self' 'unsafe-inline'` (plus `styles` extensions) instead of the nonce: for a page
   * whose HTML carries `style=""` attributes or `<style>` written at runtime (a React theme, a
   * server-rendered head, Leaflet), which a nonce cannot cover and which 'unsafe-inline' only allows
   * without one. Scripts keep the nonce and 'strict-dynamic'. An inline style runs no code; what it
   * risks is CSS exfiltration, bounded by `connect-src` and `img-src`. Default false.
   */
  readonly inlineStyles?: boolean;
  /** Path prefixes the app's own pages may frame (`/preview/`): each starts with `/`, no `*`, no `..`. */
  readonly framedBySelf?: readonly string[];
  /**
   * Strict-Transport-Security, sent only over https. Default `max-age=63072000` (2 years) WITHOUT
   * includeSubDomains or preload: an app answers on a client's own domain too (`hildeyasociados.com`),
   * and either would bind every subdomain of that client to https (preload, for good). `false`: none.
   * `includeSubDomainsFor`: host suffixes where includeSubDomains is safe because the platform owns
   * every subdomain (`['solobrand.site']` → `sbapp-9.solobrand.site` gets it, a client domain never).
   */
  readonly hsts?: false | { readonly maxAge?: number; readonly includeSubDomainsFor?: readonly string[] };
}

export interface PageSecurity {
  /** The CSP for a page at `path` with `nonce`. */
  csp(path: string, nonce: string): string;
  /**
   * The response with the page headers; an HTML body also gets `nonce` on its same-origin
   * `<script src>` and stylesheet / modulepreload links. Not HTML: only nosniff. `nonce` defaults to a fresh one; inside
   * the kernel pass `cspNonce(ctx)`.
   */
  apply(response: Response, request: Request, nonce?: string): Promise<Response>;
}

const DIRECTIVE: Readonly<Record<keyof PageExtensions, string>> = {
  frames: 'frame-src',
  images: 'img-src',
  media: 'media-src',
  connect: 'connect-src',
  scripts: 'script-src',
  styles: 'style-src',
  fonts: 'font-src',
  workers: 'worker-src',
};

const ORIGIN = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?$/;

const WSS_ORIGIN = new RegExp(`^wss${ORIGIN.source.slice(6)}`);
const HTTPS_PATH = new RegExp(`${ORIGIN.source.slice(0, -1)}(?:/[A-Za-z0-9._~%-]+)*/$`);

/** What each extension accepts besides exact https origins. */
function accepted(key: keyof PageExtensions, source: string): boolean {
  if (ORIGIN.test(source)) return true;
  switch (key) {
    case 'images':
    case 'media':
      return source === 'https:';
    case 'connect':
      return WSS_ORIGIN.test(source);
    case 'scripts':
      return source === 'blob:' || HTTPS_PATH.test(source);
    case 'workers':
      return source === 'blob:';
    default:
      return false;
  }
}

const FEATURE = /^[a-z][a-z0-9-]*$/;

function validate(options: PageSecurityOptions): void {
  for (const [key, origins] of Object.entries(options.extensions ?? {}) as [keyof PageExtensions, readonly string[] | undefined][]) {
    if (!(key in DIRECTIVE)) throw new TypeError(`createPageSecurity: unknown extension ${key}`);
    for (const o of origins ?? []) if (!accepted(key, o)) throw new TypeError(`createPageSecurity: ${key} does not take ${o} (exact https origins; see PageExtensions for what else each directive takes)`);
  }
  for (const [feature, allow] of Object.entries(options.permissions ?? {})) {
    if (!FEATURE.test(feature)) throw new TypeError(`createPageSecurity: permissions: bad feature ${feature}`);
    for (const a of allow) if (a !== 'self' && !ORIGIN.test(a)) throw new TypeError(`createPageSecurity: permissions.${feature} takes self or exact https origins: ${a}`);
  }
  for (const p of options.framedBySelf ?? []) {
    if (!p.startsWith('/') || p.includes('*') || p.includes('..') || /[\s?#]/.test(p)) throw new TypeError(`createPageSecurity: framedBySelf takes path prefixes like /preview/: ${p}`);
  }
}

function directives(extensions: PageExtensions, framedBySelf: boolean, inlineStyles = false): CspDirectives {
  const out: Record<string, string[]> = Object.fromEntries(Object.entries(DEFAULT_CSP).map(([k, v]) => [k, [...v]]));
  for (const [key, origins] of Object.entries(extensions) as [keyof PageExtensions, readonly string[] | undefined][]) {
    if (origins === undefined || origins.length === 0) continue;
    const name = DIRECTIVE[key];
    out[name] = [...new Set([...(out[name] ?? ["'self'"]), ...origins])];
  }
  if (framedBySelf) out['frame-ancestors'] = ["'self'"];
  if (inlineStyles) out['style-src'] = ["'self'", "'unsafe-inline'", ...(out['style-src'] ?? []).filter((s) => s !== "'self'" && s !== "'nonce'")];
  return out;
}

/** A same-origin URL: a path (`/assets/a.js`) or relative (`assets/a.js`), never `//host` or a scheme. */
export function sameOriginRef(value: string | null): boolean {
  if (value === null) return false;
  const v = value.trim();
  return v !== '' && !v.startsWith('//') && !/^[a-z][a-z0-9+.-]*:/i.test(v);
}

const TAG = /<(script|link)\b[^>]*>/gi;

/**
 * Writes `nonce` into the BUILT page's own files only: `<script src>` and stylesheet / modulepreload
 * `<link href>` of the same origin, without a nonce yet. Inline `<script>` / `<style>` never get one,
 * so anything written into the HTML later (a head the app renders from data) cannot ride on it.
 */
export function nonceHtml(html: string, nonce: string): string {
  return html.replace(TAG, (tag, name: string) => {
    if (/\snonce\s*=/i.test(tag)) return tag;
    const attr = (n: string): string | null => new RegExp(`\\s${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((x) => x !== undefined) ?? null;
    const ok = name.toLowerCase() === 'script' ? sameOriginRef(attr('src')) : /^(?:stylesheet|modulepreload)$/i.test(attr('rel') ?? '') && sameOriginRef(attr('href'));
    return ok ? tag.replace(/^<(script|link)/i, (open) => `${open} nonce="${nonce}"`) : tag;
  });
}

interface RewriterLike {
  on(selector: string, handler: { element(el: { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void }): void }): RewriterLike;
  transform(response: Response): Response;
}

export function createPageSecurity(options: PageSecurityOptions = {}): PageSecurity {
  validate(options);
  const extensions = options.extensions ?? {};
  const framedPrefixes = (options.framedBySelf ?? []).map((p) => (p.endsWith('/') ? p : `${p}/`));
  /** `/preview/` covers `/preview` and everything under it, never `/previews`. */
  const framedHere = (path: string): boolean => framedPrefixes.some((p) => path === p.slice(0, -1) || path.startsWith(p));
  const normal = directives(extensions, false, options.inlineStyles === true);
  const framed = directives(extensions, true, options.inlineStyles === true);
  // A bad directive is a deploy error, not a 500 per page.
  buildCsp(normal, 'validation');
  const permissions = Object.entries({ ...DEFAULT_PERMISSIONS_POLICY, ...(options.permissions ?? {}) })
    .map(([f, allow]) => `${f}=(${allow.map((a) => (a === 'self' ? 'self' : `"${a}"`)).join(' ')})`)
    .join(', ');

  const hsts =
    options.hsts === false
      ? null
      : { maxAge: Math.max(0, Math.floor(options.hsts?.maxAge ?? 63072000)), includeSubDomainsFor: (options.hsts?.includeSubDomainsFor ?? []).map((s) => s.toLowerCase().replace(/^\./, '')) };
  for (const s of hsts?.includeSubDomainsFor ?? []) {
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(s)) throw new TypeError(`createPageSecurity: hsts.includeSubDomainsFor takes host suffixes like solobrand.site: ${s}`);
  }

  const csp = (path: string, nonce: string): string => buildCsp(framedHere(path) ? framed : normal, nonce);

  return {
    csp,
    async apply(response, request, given) {
      const headers = new Headers(response.headers);
      headers.set('X-Content-Type-Options', 'nosniff');
      if (!(headers.get('content-type') ?? '').toLowerCase().includes('text/html')) {
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      }
      const url = new URL(request.url);
      const nonce = given ?? base64url(crypto.getRandomValues(new Uint8Array(16)));
      const selfFramed = framedHere(url.pathname);
      headers.set('Content-Security-Policy', csp(url.pathname, nonce));
      headers.set('X-Frame-Options', selfFramed ? 'SAMEORIGIN' : 'DENY');
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
      headers.set('Permissions-Policy', permissions);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      headers.set('X-DNS-Prefetch-Control', 'off');
      if (hsts !== null && url.protocol === 'https:') {
        const host = url.hostname.toLowerCase();
        const sub = hsts.includeSubDomainsFor.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
        headers.set('Strict-Transport-Security', `max-age=${hsts.maxAge}${sub ? '; includeSubDomains' : ''}`);
      } else headers.delete('Strict-Transport-Security');
      headers.delete('X-Powered-By');
      headers.delete('content-length');
      headers.delete('etag');
      if (request.method === 'HEAD' || response.body === null) return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      const Rewriter = (globalThis as { HTMLRewriter?: new () => RewriterLike }).HTMLRewriter;
      const base = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      if (Rewriter !== undefined) {
        type El = { getAttribute(n: string): string | null; setAttribute(n: string, v: string): void };
        const add = (attr: string) => ({ element: (el: El) => (el.getAttribute('nonce') === null && sameOriginRef(el.getAttribute(attr)) ? el.setAttribute('nonce', nonce) : undefined) });
        return new Rewriter().on('script[src]', add('src')).on('link[rel="stylesheet"][href]', add('href')).on('link[rel="modulepreload"][href]', add('href')).transform(base);
      }
      return new Response(nonceHtml(await base.text(), nonce), { status: response.status, statusText: response.statusText, headers });
    },
  };
}

/**
 * `web/public/_headers` (Cloudflare's static assets) from the same policy, so a file the platform
 * serves without the Worker says the same as a page the Worker serves. A static file cannot carry
 * a nonce: its CSP is DEFAULT_CSP with the nonce and 'strict-dynamic' dropped from script-src and
 * the nonce replaced by 'unsafe-inline' in style-src. The template's `_headers` is this, a test
 * keeps them equal.
 */
export function staticHeadersFile(): string {
  return [
    '# Security headers for files Cloudflare serves without the Worker. Pages the Worker serves get the',
    '# same policy with a nonce (createPageSecurity, @solobrand/http). Generated from it: do not edit.',
    '/*',
    ...staticHeaders().map(([name, value]) => `  ${name}: ${value}`),
    '',
  ].join('\n');
}

/** The same, for a file the Worker itself hands out (`builtFile`). */
export function staticHeaders(): readonly (readonly [string, string])[] {
  const csp: Record<string, string[]> = {};
  for (const [name, sources] of Object.entries(DEFAULT_CSP)) {
    if (name === 'script-src') csp[name] = sources.filter((s) => s !== "'nonce'" && s !== "'strict-dynamic'");
    else if (name === 'style-src') csp[name] = sources.map((s) => (s === "'nonce'" ? "'unsafe-inline'" : s));
    else csp[name] = [...sources];
  }
  const permissions = Object.entries(DEFAULT_PERMISSIONS_POLICY).map(([f, allow]) => `${f}=(${allow.join(' ')})`).join(', ');
  return [
    ['X-Content-Type-Options', 'nosniff'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
    ['X-Frame-Options', 'DENY'],
    ['Cross-Origin-Opener-Policy', 'same-origin'],
    ['Cross-Origin-Resource-Policy', 'same-origin'],
    ['Permissions-Policy', permissions],
    ['Content-Security-Policy', buildCsp(csp, 'unused')],
  ];
}
