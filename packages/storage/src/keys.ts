/**
 * Object keys (T-ST-1). A key is a `/`-separated path of non-empty segments; it never
 * starts with `/`, never holds `.` / `..` segments, backslashes, `%` (so `%2e%2e` and
 * `%2f` cannot be decoded into traversal later), or control characters. Keys are NFC
 * normalized so two spellings of the same name are the same key.
 */
import { AppError, err, ok, type Result } from '@solobrand/core';

/** R2 allows 1024 bytes; we stay well below so prefixes always fit. */
export const MAX_KEY_LENGTH = 512;

// C0/C1 controls, backslash, `%`, line/paragraph separators and the BOM.
const FORBIDDEN = new RegExp('[\\x00-\\x1f\\x7f-\\x9f\\\\%' + String.fromCharCode(0x2028, 0x2029, 0xfeff) + ']');

function invalid(field: 'key' | 'prefix'): AppError {
  const messageKey = field === 'key' ? 'storage.errors.invalid_key' : 'storage.errors.invalid_prefix';
  return new AppError('validation_failed', messageKey, { errors: { [field]: [messageKey] } });
}

function check(value: unknown, field: 'key' | 'prefix'): Result<string, AppError> {
  if (typeof value !== 'string') return err(invalid(field));
  const key = value.normalize('NFC');
  if (key.length === 0 || key.length > MAX_KEY_LENGTH) return err(invalid(field));
  if (FORBIDDEN.test(key) || key.startsWith('/')) return err(invalid(field));
  const segments = key.split('/');
  // A prefix ends in `/` (its last segment is then empty); a key may not.
  const last = segments.length - 1;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i] as string;
    if (s === '' && field === 'prefix' && i === last && i > 0) continue;
    // Empty (`a//b`), whitespace-only and dot segments are refused.
    if (s.trim() === '' || s === '.' || s === '..') return err(invalid(field));
  }
  return ok(key);
}

/** The normalized key, or `validation_failed` (`storage.errors.invalid_key`). */
export function normalizeKey(key: unknown): Result<string, AppError> {
  return check(key, 'key');
}

/**
 * A list prefix: a folder — same rules as a key, never empty (T-ST-4), and it MUST end
 * in `/`, or `users/1` would also list `users/10/…` (AUD-08).
 */
export function normalizePrefix(prefix: unknown): Result<string, AppError> {
  const p = check(prefix, 'prefix');
  if (p.ok && !p.value.endsWith('/')) return err(invalid('prefix'));
  return p;
}

/** Throws the `AppError` instead of returning it. */
export function assertKey(key: unknown): string {
  const r = normalizeKey(key);
  if (!r.ok) throw r.error;
  return r.value;
}

function userSegment(userId: number | string): string {
  const id = typeof userId === 'number' ? String(userId) : userId;
  if (typeof userId === 'number' && !(Number.isSafeInteger(userId) && userId > 0)) throw invalid('key');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw invalid('key');
  return id;
}

/** `users/<id>/` — the only prefix a user's own listing should use. */
export function userPrefix(userId: number | string): string {
  return `users/${userSegment(userId)}/`;
}

/**
 * `users/<id>/<name>`: namespaces a file per user. `name` is validated as a key, so
 * `../2/x` or `/etc` can never escape the user's folder. Throws `validation_failed`.
 */
export function userKey(userId: number | string, name: string): string {
  return assertKey(userPrefix(userId) + assertKey(name));
}

/** Percent-encodes each segment for a URL path; `decodeKeyPath` reverses it. */
export function encodeKeyPath(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

export function decodeKeyPath(path: string): Result<string, AppError> {
  try {
    return normalizeKey(path.split('/').map(decodeURIComponent).join('/'));
  } catch {
    return err(invalid('key'));
  }
}

/** A key that is never public, whatever the list says (SB·6): `..`, `//`, `\`, `%`, control characters, a leading `/`. */
export function oddKey(key: string): boolean {
  return key === '' || key.startsWith('/') || key.includes('..') || key.includes('//') || key.includes('\\') || key.includes('%') || /[\u0000-\u001f\u007f]/.test(key);
}
