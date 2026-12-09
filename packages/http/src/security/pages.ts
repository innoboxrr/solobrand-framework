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

/** Exact https origins added to one directive each (never a wildcard, a path or another scheme). */
export interface PageExtensions {
  readonly frames?: readonly string[];
  readonly images?: readonly string[];
  readonly media?: readonly string[];
  readonly connect?: readonly string[];
  readonly scripts?: readonly string[];
  readonly styles?: readonly string[];
  readonly fonts?: readonly string[];
}

export interface PageSecurityOptions {
  readonly extensions?: PageExtensions;
  /** Path prefixes the app's own pages may frame (`/preview/`): each starts with `/`, no `*`, no `..`. */
  readonly framedBySelf?: readonly string[];
  /** Default 2 years with includeSubDomains, sent only over https. `false`: none. */
  readonly hsts?: false;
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
};

const ORIGIN = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?$/;

function validate(options: PageSecurityOptions): void {
  for (const [key, origins] of Object.entries(options.extensions ?? {}) as [keyof PageExtensions, readonly string[] | undefined][]) {
    if (!(key in DIRECTIVE)) throw new TypeError(`createPageSecurity: unknown extension ${key}`);
    for (const o of origins ?? []) if (!ORIGIN.test(o)) throw new TypeError(`createPageSecurity: ${key} takes exact https origins (no wildcard, path or other scheme): ${o}`);
  }
  for (const p of options.framedBySelf ?? []) {
    if (!p.startsWith('/') || p.includes('*') || p.includes('..') || /[\s?#]/.test(p)) throw new TypeError(`createPageSecurity: framedBySelf takes path prefixes like /preview/: ${p}`);
  }
}

function directives(extensions: PageExtensions, framedBySelf: boolean): CspDirectives {
  const out: Record<string, string[]> = Object.fromEntries(Object.entries(DEFAULT_CSP).map(([k, v]) => [k, [...v]]));
  for (const [key, origins] of Object.entries(extensions) as [keyof PageExtensions, readonly string[] | undefined][]) {
    if (origins === undefined || origins.length === 0) continue;
    const name = DIRECTIVE[key];
    out[name] = [...new Set([...(out[name] ?? ["'self'"]), ...origins])];
  }
  if (framedBySelf) out['frame-ancestors'] = ["'self'"];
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
  const normal = directives(extensions, false);
  const framed = directives(extensions, true);
  // A bad directive is a deploy error, not a 500 per page.
  buildCsp(normal, 'validation');
  const permissions = Object.entries(DEFAULT_PERMISSIONS_POLICY).map(([f, allow]) => `${f}=(${allow.join(' ')})`).join(', ');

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
      if (options.hsts !== false && url.protocol === 'https:') headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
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
  const csp: Record<string, string[]> = {};
  for (const [name, sources] of Object.entries(DEFAULT_CSP)) {
    if (name === 'script-src') csp[name] = sources.filter((s) => s !== "'nonce'" && s !== "'strict-dynamic'");
    else if (name === 'style-src') csp[name] = sources.map((s) => (s === "'nonce'" ? "'unsafe-inline'" : s));
    else csp[name] = [...sources];
  }
  const permissions = Object.entries(DEFAULT_PERMISSIONS_POLICY).map(([f, allow]) => `${f}=(${allow.join(' ')})`).join(', ');
  return [
    '# Security headers for files Cloudflare serves without the Worker. Pages the Worker serves get the',
    '# same policy with a nonce (createPageSecurity, @solobrand/http). Generated from it: do not edit.',
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  X-Frame-Options: DENY',
    '  Cross-Origin-Opener-Policy: same-origin',
    '  Cross-Origin-Resource-Policy: same-origin',
    `  Permissions-Policy: ${permissions}`,
    `  Content-Security-Policy: ${buildCsp(csp, 'unused')}`,
    '',
  ].join('\n');
}
