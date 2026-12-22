/**
 * Where an authorization code may be sent. This is the defence against consent phishing with open
 * registration: anyone can register a client called «Claude», but its code only travels to a host
 * the APP trusts or to the person's own computer (loopback), never to a site of the attacker.
 */

/**
 * The hosts every app trusts out of the box, exact names only:
 * - Anthropic's (claude.ai, Desktop and mobile share `https://claude.ai/api/mcp/auth_callback`);
 * - OpenAI's ChatGPT (developers.openai.com/apps-sdk/build/auth, «Redirect URL»): a connector's code comes back to
 *   `https://chatgpt.com/connector_platform_oauth_redirect` when the server returns `iss` (RFC 9207, ours does),
 *   or to `https://chatgpt.com/connector/oauth/{callback_id}` otherwise. Both on `chatgpt.com`, nothing else.
 */
export const DEFAULT_REDIRECT_HOSTS: readonly string[] = Object.freeze(['claude.ai', 'claude.com', 'chatgpt.com']);

export const MAX_REDIRECT_URI = 512;

const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** Printable ASCII without what could end an attribute, a header or a URL early. */
const PLAIN = /^[!#$%&()*+,\-./0-9:;=?@A-Z[\]_a-z~]+$/;

/** The trusted hosts, checked at boot: exact names, no wildcard, scheme, port or path. */
export function checkRedirectHosts(hosts: readonly string[]): readonly string[] {
  for (const h of hosts) if (typeof h !== 'string' || !HOST.test(h)) throw new Error(`@solobrand/auth: "${String(h)}" is not an exact host name for OAuth redirects`);
  return Object.freeze([...hosts]);
}

export function isLoopback(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK.has(url.hostname);
}

/** A redirect URI that may be registered here, or null: exact https host of the list, or http loopback. */
export function parseRedirectUri(value: unknown, hosts: readonly string[]): URL | null {
  if (typeof value !== 'string' || value.length > MAX_REDIRECT_URI || !PLAIN.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username !== '' || url.password !== '' || value.includes('#')) return null;
  if (isLoopback(url)) return url;
  return url.protocol === 'https:' && url.port === '' && hosts.includes(url.hostname) ? url : null;
}

/**
 * Whether `asked` is one of the client's registered URIs: the exact string; for loopback, the same
 * URI on any port (RFC 8252 §7.3: a native app listens on whatever port is free).
 */
export function redirectMatches(asked: string, registered: readonly string[], hosts: readonly string[]): boolean {
  const url = parseRedirectUri(asked, hosts);
  if (url === null) return false;
  if (registered.includes(asked)) return true;
  if (!isLoopback(url)) return false;
  return registered.some((r) => {
    const own = parseRedirectUri(r, hosts);
    return own !== null && isLoopback(own) && own.hostname === url.hostname && own.pathname === url.pathname && own.search === url.search;
  });
}
