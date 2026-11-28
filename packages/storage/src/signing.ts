/**
 * Signed URLs (T-ST-2): `HMAC-SHA256(secret, "sb-storage-v1\n" + key + "\n" + expires)`,
 * base64url, verified with `crypto.subtle.verify` (constant time). Expiry is a Unix
 * timestamp in seconds, enforced on verify; lifetimes are capped at `MAX_TTL_SECONDS`.
 */
import { AppError, err, internalError, ok, type Result } from '@solobrand/core';
import { decodeKeyPath, encodeKeyPath, normalizeKey } from './keys.js';

/** Seven days, like S3 presigned URLs. */
export const MAX_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Where `signedUrl()` points and `serveSigned()` answers by default. */
export const DEFAULT_BASE_PATH = '/files/';

const CONTEXT = 'sb-storage-v1';
const encoder = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    if (keyCache.size > 16) keyCache.clear();
    keyCache.set(secret, k);
  }
  return k;
}

const payload = (key: string, expires: number): Uint8Array => encoder.encode(`${CONTEXT}\n${key}\n${expires}`);

function toBase64Url(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(text)) return null; // 32 bytes, unpadded
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '=');
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function sign(secret: string, key: string, expires: number): Promise<string> {
  return toBase64Url(await crypto.subtle.sign('HMAC', await hmacKey(secret), payload(key, expires)));
}

export interface SignOptions {
  /** Path prefix the app serves files under (default `/files/`). */
  readonly basePath?: string;
  /** Prepended to the path to make an absolute URL, e.g. `https://app.example.com`. */
  readonly origin?: string;
  /** Unix milliseconds; defaults to `Date.now()`. */
  readonly now?: () => number;
}

function basePathOf(options: SignOptions): string {
  const base = options.basePath ?? DEFAULT_BASE_PATH;
  if (!/^\/([A-Za-z0-9._~-]+\/)*$/.test(base)) {
    throw internalError('storage.errors.invalid_base_path', { basePath: base }, `Invalid storage basePath "${base}": it must start and end with "/".`);
  }
  return base;
}

export async function signUrl(secret: string, key: string, ttlSeconds: number, options: SignOptions = {}): Promise<string> {
  const k = normalizeKey(key);
  if (!k.ok) throw k.error;
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_TTL_SECONDS) {
    throw new AppError('internal', 'storage.errors.invalid_ttl', { params: { ttl: String(ttlSeconds), max: MAX_TTL_SECONDS } });
  }
  const now = (options.now ?? Date.now)();
  const expires = Math.floor(now / 1000) + ttlSeconds;
  const signature = await sign(secret, k.value, expires);
  const path = `${basePathOf(options)}${encodeKeyPath(k.value)}?expires=${expires}&signature=${signature}`;
  return (options.origin ?? '').replace(/\/+$/, '') + path;
}

const forbidden = (messageKey: string): AppError => new AppError('forbidden', messageKey);

/**
 * The key a signed URL grants, or `forbidden`: `storage.errors.invalid_signature`
 * (tampered key/expiry/signature, wrong path) or `storage.errors.link_expired`.
 * The signature is checked before the expiry, so an attacker learns nothing from it.
 */
export async function verifySignedUrl(url: URL | string, secret: string, options: SignOptions = {}): Promise<Result<string, AppError>> {
  const u = typeof url === 'string' ? new URL(url, 'http://localhost') : url;
  const base = basePathOf(options);
  const bad = err(forbidden('storage.errors.invalid_signature'));
  if (!u.pathname.startsWith(base)) return bad;
  const key = decodeKeyPath(u.pathname.slice(base.length));
  if (!key.ok) return bad;
  const expiresRaw = u.searchParams.getAll('expires');
  const sigRaw = u.searchParams.getAll('signature');
  if (expiresRaw.length !== 1 || sigRaw.length !== 1) return bad;
  const expiresText = expiresRaw[0] as string;
  if (!/^[1-9][0-9]{0,11}$/.test(expiresText)) return bad;
  const expires = Number(expiresText);
  const signature = fromBase64Url(sigRaw[0] as string);
  if (!signature) return bad;
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), signature, payload(key.value, expires));
  if (!valid) return bad;
  const nowSeconds = Math.floor((options.now ?? Date.now)() / 1000);
  if (expires <= nowSeconds) return err(forbidden('storage.errors.link_expired'));
  // A link minted with a longer lifetime than we allow (an old secret, a bug) is refused too.
  if (expires - nowSeconds > MAX_TTL_SECONDS) return bad;
  return ok(key.value);
}
