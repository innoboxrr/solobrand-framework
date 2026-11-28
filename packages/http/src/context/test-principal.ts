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
 *   2. `env.SOLOBRAND_TEST_KEY` is a string of ≥ 32 chars equal (constant time)
 *      to the key header. `createTestApp` generates a fresh random key per app.
 * Anything else — flag missing or different, key missing, short or wrong,
 * malformed principal — and the hook returns null: the request is anonymous.
 * Deploys never set these vars, so in production the headers are inert noise.
 */
import type { Middleware, Principal } from '../contracts.js';

export const TEST_PRINCIPAL_HEADER = 'x-solobrand-test-principal';
export const TEST_KEY_HEADER = 'x-solobrand-test-key';
export const TESTING_FLAG = 'SOLOBRAND_TESTING';
export const TESTING_KEY = 'SOLOBRAND_TEST_KEY';
const MIN_KEY_LENGTH = 32;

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

/** A random key for `env.SOLOBRAND_TEST_KEY` (32 bytes, hex). */
export function generateTestKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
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

/** True only when the env enables the hook: flag exactly '1' and a long-enough key. */
export function testHookEnabled(env: Readonly<Record<string, unknown>>): boolean {
  const key = env[TESTING_KEY];
  return env[TESTING_FLAG] === '1' && typeof key === 'string' && key.length >= MIN_KEY_LENGTH;
}

/**
 * The principal a test asked for, or null. Guards call this first and fall back
 * to their real credential check when it returns null.
 */
export function readTestPrincipal(request: Request, env: Readonly<Record<string, unknown>>): Principal | null {
  if (!testHookEnabled(env)) return null;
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
