/**
 * Shared crypto helpers for every auth sub-front (sessions, tokens, accounts).
 * WebCrypto only: runs on Workers and Node ≥ 20.
 */

const encoder = new TextEncoder();

/** Minimum random bytes for any secret token. */
export const MIN_TOKEN_BYTES = 32;

/** Bytes → base64url without padding. */
export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i] as number);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** base64url (padded or not) → bytes, or null when the input is not base64url. */
export function base64UrlDecode(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(text)) return null;
  const b64 = text.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (b64.length % 4 === 1) return null;
  try {
    const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Cryptographically random bytes (crypto.getRandomValues). */
export function randomBytes(length: number): Uint8Array {
  if (!Number.isInteger(length) || length <= 0) throw new RangeError('randomBytes: length must be a positive integer');
  const out = new Uint8Array(length);
  // getRandomValues is capped at 65536 bytes per call.
  for (let i = 0; i < length; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(length, i + 65536)));
  return out;
}

/** A random secret token, base64url. Never fewer than 32 bytes of entropy. */
export function randomToken(bytes: number = MIN_TOKEN_BYTES): string {
  return base64UrlEncode(randomBytes(Math.max(bytes, MIN_TOKEN_BYTES)));
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] as number).toString(16).padStart(2, '0');
  return out;
}

/** SHA-256 of a UTF-8 string (or bytes), lowercase hex. How every secret token is stored. */
export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  return bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
}

/**
 * Constant-time equality. The time depends only on the length of `b`
 * (the attacker-controlled side should be `a`); a length mismatch still
 * walks the whole of `b` and returns false.
 */
export function timingSafeEqual(a: string | Uint8Array, b: string | Uint8Array): boolean {
  const x = typeof a === 'string' ? encoder.encode(a) : a;
  const y = typeof b === 'string' ? encoder.encode(b) : b;
  let diff = x.length ^ y.length;
  for (let i = 0; i < y.length; i++) diff |= (x[i % Math.max(x.length, 1)] ?? 0) ^ (y[i] as number);
  return diff === 0;
}
