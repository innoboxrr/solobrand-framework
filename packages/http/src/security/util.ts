/** Small WebCrypto-only helpers shared by the security middleware. */

const encoder = new TextEncoder();

/** base64url without padding, no Buffer. */
export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/**
 * Constant-time string comparison: the time depends only on the longer
 * length, never on where the first difference is. A length mismatch is
 * folded into the result instead of returning early.
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Returns a copy of `response` whose headers can be changed. Responses from
 * `fetch()` (and some built by the runtime) have immutable headers. A 101
 * (WebSocket upgrade) cannot be rebuilt and is returned as is.
 */
export function mutable(response: Response): Response {
  if (response.status === 101) return response;
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}

/** Adds a token to `Vary` without duplicating it. */
export function appendVary(headers: Headers, value: string): void {
  const current = headers.get('Vary');
  if (!current) {
    headers.set('Vary', value);
    return;
  }
  const parts = current.split(',').map((p) => p.trim().toLowerCase());
  if (parts.includes('*') || parts.includes(value.toLowerCase())) return;
  headers.set('Vary', `${current}, ${value}`);
}

export const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
