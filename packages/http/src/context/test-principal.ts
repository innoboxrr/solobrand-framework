/**
 * The `actingAs()` test hook — Workers-safe, no dependencies (moved here from
 * @solobrand/testing, which re-exports it, so the auth guards can read it).
 *
 * `TestApp.actingAs(user)` sends two headers:
 *
 *   X-SoloBrand-Test-Principal: base64url(JSON principal)
 *   X-SoloBrand-Test-Key:       the per-test-app random key
 *
 * A guard honours them ONLY when BOTH hold:
 *   1. `env.SOLOBRAND_TESTING === '1'` (exactly the string '1'), and
 *   2. `env.SOLOBRAND_TEST_KEY` looks like ≥ 32 random bytes (`generateTestKey()`:
 *      64 hex chars; or ≥ 43 base64url chars) and is not trivial (one repeated
 *      character, a short repeating pattern, few distinct characters, a known
 *      placeholder such as «changeme»), and the key header equals it in
 *      constant time. `createTestApp` generates a fresh random key per app.
 *   3. the request — and `env.APP_URL` when set — is on a local origin
 *      (localhost, loopback, `*.localhost`, `.test`): never on a deployed host.
 * Anything else — flag missing or different, key missing, short, weak or wrong,
 * a non-local origin, a malformed principal — and the hook returns null.
 * Deploys never set these vars, so in production the headers are inert noise;
 * the kernel logs a warning at boot when the flag is on outside a local origin
 * (SEC-013).
 */
import type { Middleware, Principal } from '../contracts.js';

export const TEST_PRINCIPAL_HEADER = 'x-solobrand-test-principal';
export const TEST_KEY_HEADER = 'x-solobrand-test-key';
export const TESTING_FLAG = 'SOLOBRAND_TESTING';
export const TESTING_KEY = 'SOLOBRAND_TEST_KEY';
/** 32 bytes: 64 hex chars, or 43 base64url chars. */
const MIN_HEX_LENGTH = 64;
const MIN_BASE64URL_LENGTH = 43;
const MIN_DISTINCT_CHARS = 8;
const MAX_PATTERN_PERIOD = 16;
const PLACEHOLDERS = ['changeme', 'password', 'secret', 'letmein', 'qwerty', 'solobrand', 'testkey', 'example', 'default', '123456', 'abcdef'];

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): string | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

/**
 * A random key for `env.SOLOBRAND_TEST_KEY` (32 bytes, hex) that `testKeyAcceptable` takes.
 * About 1 random key in 140 000 contains a placeholder run (`123456`, `abcdef`): drawn again.
 */
export function generateTestKey(): string {
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    if (testKeyAcceptable(key)) return key;
  }
}

/** The header value for a principal (what `actingAs` sends). */
export function encodeTestPrincipal(principal: Principal): string {
  return base64UrlEncode(JSON.stringify(principal));
}

function parsePrincipal(json: string): Principal | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const { id, email, emailVerifiedAt, via, scopes } = v;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return null;
  if (typeof email !== 'string' || email === '') return null;
  if (emailVerifiedAt !== null && typeof emailVerifiedAt !== 'string') return null;
  if (via !== 'session' && via !== 'token') return null;
  let parsedScopes: readonly string[] | '*';
  if (scopes === '*') parsedScopes = '*';
  else if (Array.isArray(scopes) && scopes.every((s): s is string => typeof s === 'string')) parsedScopes = [...scopes];
  else return null;
  return { id, email, emailVerifiedAt, via, scopes: parsedScopes };
}

/**
 * True when `key` can gate the hook: the shape of ≥ 32 random bytes and not a
 * memorable or patterned value. A random `generateTestKey()` always passes
 * (P(< 8 distinct hex digits in 64) is negligible).
 */
export function testKeyAcceptable(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const hex = /^[0-9a-f]+$/i.test(key);
  if (hex ? key.length < MIN_HEX_LENGTH : !/^[A-Za-z0-9_-]+$/.test(key) || key.length < MIN_BASE64URL_LENGTH) return false;
  if (new Set(key.toLowerCase()).size < MIN_DISTINCT_CHARS) return false;
  // Periodic keys ("abcabc…", "0123456789abcdef" × 4) are typed, not generated.
  for (let period = 1; period <= MAX_PATTERN_PERIOD; period++) {
    let periodic = true;
    for (let i = period; i < key.length && periodic; i++) if (key[i] !== key[i - period]) periodic = false;
    if (periodic) return false;
  }
  // Separators do not hide a placeholder: «CHANGE_ME_…», «change-me» (SEC-016).
  const lower = key.toLowerCase().replace(/[-_]/g, '');
  return !PLACEHOLDERS.some((word) => lower.includes(word));
}

/** True only when the env enables the hook: flag exactly '1' and an acceptable key. */
export function testHookEnabled(env: Readonly<Record<string, unknown>>): boolean {
  return env[TESTING_FLAG] === '1' && testKeyAcceptable(env[TESTING_KEY]);
}

/** localhost, loopback, `*.localhost` and the reserved `.test` TLD (createTestApp's origin). */
export function isLocalOrigin(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]' || host === 'test' || host.endsWith('.test');
}

/**
 * What the kernel says at boot about the hook (null: nothing to say). The flag
 * on outside a local origin is a warning even when the key is weak (the hook
 * then stays off, which is also worth knowing).
 */
export function testHookWarning(env: Readonly<Record<string, unknown>>, requestUrl: string): { message: string; context: Record<string, unknown> } | null {
  if (env[TESTING_FLAG] !== '1') return null;
  const appUrl = typeof env.APP_URL === 'string' ? env.APP_URL : null;
  const local = isLocalOrigin(requestUrl) && (appUrl === null || isLocalOrigin(appUrl));
  const keyOk = testKeyAcceptable(env[TESTING_KEY]);
  if (local && keyOk) return null;
  return {
    message: 'http.test_hook_enabled',
    context: {
      flag: TESTING_FLAG,
      local,
      // Never the key itself: only whether it is usable.
      keyAcceptable: keyOk,
      hookActive: keyOk,
      origin: (() => {
        try {
          return new URL(requestUrl).origin;
        } catch {
          return null;
        }
      })(),
    },
  };
}

/**
 * The principal a test asked for, or null. Guards call this first and fall back
 * to their real credential check when it returns null.
 */
export function readTestPrincipal(request: Request, env: Readonly<Record<string, unknown>>): Principal | null {
  if (!testHookEnabled(env)) return null;
  // Inert outside a local origin, whatever the env says (SEC-016): a deploy that
  // inherited SOLOBRAND_TESTING and a strong key still cannot be signed into.
  if (!isLocalOrigin(request.url)) return null;
  if (typeof env.APP_URL === 'string' && !isLocalOrigin(env.APP_URL)) return null;
  const key = env[TESTING_KEY] as string;
  const sentKey = request.headers.get(TEST_KEY_HEADER);
  const encoded = request.headers.get(TEST_PRINCIPAL_HEADER);
  if (sentKey === null || encoded === null) return null;
  if (!constantTimeEqual(sentKey, key)) return null;
  const json = base64UrlDecode(encoded);
  return json === null ? null : parsePrincipal(json);
}

/**
 * The hook as a global middleware, for kernels that want it before the auth
 * guards run: sets `ctx.user` from the hook when it is enabled and no user is
 * set yet. Harmless in production (the hook is off there).
 */
export const testPrincipalMiddleware: Middleware = async (ctx, next) => {
  if (ctx.user === null) {
    const principal = readTestPrincipal(ctx.request, ctx.app.env);
    if (principal !== null) ctx.user = principal;
  }
  return next();
};
