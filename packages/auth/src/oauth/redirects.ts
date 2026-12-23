/**
 * Where an authorization code may be sent. This is the defence against consent phishing with open
 * registration: anyone can register a client called «Claude», but its code only travels to a host
 * the APP trusts or to the person's own computer (loopback), never to a site of the attacker.
 */

/**
 * A host the authorization code may be handed to: a bare name trusts every https path of it; `{ host, paths }`
 * trusts only the paths that match one of `paths` (each anchored `^…$`), with no query string, in canonical form.
 */
export type RedirectHost = string | { readonly host: string; readonly paths: readonly RegExp[] };

/**
 * The hosts every app trusts out of the box:
 * - Anthropic's, any path (claude.ai, Desktop and mobile share `https://claude.ai/api/mcp/auth_callback`);
 * - OpenAI's ChatGPT, ONLY its two connector callbacks (developers.openai.com/apps-sdk/build/auth, «Redirect URL»):
 *   `/connector_platform_oauth_redirect` when the server returns `iss` (RFC 9207, ours does), or
 *   `/connector/oauth/{callback_id}` otherwise. The path is pinned because chatgpt.com serves people's own content
 *   (shared chats, GPTs): with open registration an attacker registers a redirect to a page of chatgpt.com whose URL
 *   they can read, starts the flow (so PKCE is theirs) and the victim sees «chatgpt.com» and consents (T-OA-1).
 */
export const DEFAULT_REDIRECT_HOSTS: readonly RedirectHost[] = Object.freeze([
  'claude.ai',
  'claude.com',
  Object.freeze({ host: 'chatgpt.com', paths: Object.freeze([/^\/connector_platform_oauth_redirect$/, /^\/connector\/oauth\/[A-Za-z0-9_-]{1,128}$/]) }),
]);

/**
 * Redirects a known client registers TOGETHER with its loopback one, and that this server leaves out of the
 * registration instead of refusing all of it (RFC 7591 §3.2.1 lets the server replace what was asked, and the answer
 * lists what was registered). They are NOT trusted: no code is ever sent to them. VS Code sends its two web relays next
 * to `http://127.0.0.1/` (microsoft/vscode, `fetchDynamicRegistration`) and then signs in through the loopback one.
 * Exact strings; any other untrusted URI still refuses the whole registration.
 */
export const LEFT_OUT_REDIRECTS: readonly string[] = Object.freeze(['https://vscode.dev/redirect', 'https://insiders.vscode.dev/redirect']);

export const MAX_REDIRECT_URI = 512;

const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Printable ASCII without what could end an attribute, a header or a URL early. */
const PLAIN = /^[!#$%&()*+,\-./0-9:;=?@A-Z[\]_a-z~]+$/;

const hostOf = (h: RedirectHost): string => (typeof h === 'string' ? h : h.host);

/** The trusted hosts, checked at boot: exact names, no wildcard, scheme, port or path; pinned paths anchored `^…$`. */
export function checkRedirectHosts(hosts: readonly RedirectHost[]): readonly RedirectHost[] {
  for (const h of hosts) {
    const name = h !== null && typeof h === 'object' ? h.host : h;
    if (typeof name !== 'string' || !HOST.test(name)) throw new Error(`@solobrand/auth: "${String(name)}" is not an exact host name for OAuth redirects`);
    if (typeof h === 'string') continue;
    if (!Array.isArray(h.paths) || h.paths.length === 0) throw new Error(`@solobrand/auth: ${name} needs at least one path for OAuth redirects`);
    for (const p of h.paths) {
      if (!(p instanceof RegExp) || !p.source.startsWith('^\\/') || !p.source.endsWith('$') || p.flags !== '') throw new Error(`@solobrand/auth: the OAuth redirect paths of ${name} must be RegExps anchored ^\\/…$ with no flags`);
    }
  }
  return Object.freeze([...hosts]);
}

export function isLoopback(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
}

/** A redirect URI that may be registered here, or null: exact https host of the list, or http loopback. */
export function parseRedirectUri(value: unknown, hosts: readonly RedirectHost[]): URL | null {
  if (typeof value !== 'string' || value.length > MAX_REDIRECT_URI || !PLAIN.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || value.includes('#')) return null;
  if (isLoopback(url)) return url;
  if (url.protocol !== 'https:' || url.port !== '') return null;
  const rule = hosts.find((h) => hostOf(h) === url.hostname);
  if (rule === undefined) return null;
  if (typeof rule === 'string') return url;
  // A pinned host: the exact canonical URL (no `..`, `%2e`, default port or case games), no query, a listed path.
  if (url.href !== value || value.includes('?')) return null;
  return rule.paths.some((p) => p.test(url.pathname)) ? url : null;
}

/**
 * Whether `asked` is one of the client's registered URIs: the exact string; for loopback, the same
 * URI on any port (RFC 8252 §7.3: a native app listens on whatever port is free).
 */
export function redirectMatches(asked: string, registered: readonly string[], hosts: readonly RedirectHost[]): boolean {
  const url = parseRedirectUri(asked, hosts);
  if (url === null) return false;
  if (registered.includes(asked)) return true;
  if (!isLoopback(url)) return false;
  return registered.some((r) => {
    const own = parseRedirectUri(r, hosts);
    return own !== null && isLoopback(own) && own.hostname === url.hostname && own.pathname === url.pathname && own.search === url.search;
  });
}
