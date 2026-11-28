/** Cookie parsing and the session cookie's Set-Cookie line. */

const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export function assertCookieName(name: string): void {
  if (!COOKIE_NAME.test(name)) throw new RangeError(`auth.session.cookie: invalid cookie name ${JSON.stringify(name)}`);
}

/**
 * Reads one cookie from a Cookie header. Returns null when it is absent or
 * when it appears more than once with different values (cookie tossing).
 */
export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  let found: string | null = null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    let value = part.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (found !== null && found !== value) return null;
    found = value;
  }
  return found;
}

export interface SessionCookieOptions {
  readonly name: string;
  readonly sameSite: 'Lax' | 'Strict';
}

/**
 * `<name>=<value>; Path=/; HttpOnly; Secure; SameSite=…; Max-Age=…`.
 * Never a Domain: with the `__Host-` prefix the browser pins it to this origin.
 */
export function serializeSessionCookie(options: SessionCookieOptions, value: string, maxAgeSeconds: number): string {
  const maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  const parts = [`${options.name}=${value}`, 'Path=/', 'HttpOnly', 'Secure', `SameSite=${options.sameSite}`, `Max-Age=${maxAge}`];
  if (maxAge === 0) parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  return parts.join('; ');
}
