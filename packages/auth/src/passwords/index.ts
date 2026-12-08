/**
 * PBKDF2-SHA256 password hashing over WebCrypto, self-describing format:
 *
 *   pbkdf2_sha256$<iterations>$<salt b64url>$<hash b64url>
 *
 * Cloudflare Workers refuses PBKDF2 above 100 000 iterations, so that is the
 * default ceiling: a hasher configured above it fails at construction (boot),
 * never at a user's login. Outside Workers raise `maxIterations`.
 */
import type { PasswordHasher } from '../contracts.js';
import { base64UrlDecode, base64UrlEncode, randomBytes, timingSafeEqual } from '../crypto/index.js';
import { isCommonPassword } from './common.js';

export { COMMON_PASSWORDS, isCommonPassword } from './common.js';

export const PBKDF2_ALGORITHM = 'pbkdf2_sha256';
/** The Workers runtime limit for PBKDF2 iterations. */
export const WORKERS_MAX_PBKDF2_ITERATIONS = 100_000;
export const DEFAULT_PBKDF2_ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BYTES = 32;
/** Longer passwords are refused (and never hashed) to bound the work per request. */
export const MAX_PASSWORD_LENGTH = 1024;

const encoder = new TextEncoder();

export interface PasswordHasherOptions {
  readonly iterations?: number;
  /** Defaults to the Workers limit (100 000). */
  readonly maxIterations?: number;
}

export interface ParsedHash {
  readonly iterations: number;
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
}

/** Parses a stored hash; null when it is not a well-formed pbkdf2_sha256 hash. */
export function parsePasswordHash(hashed: string): ParsedHash | null {
  const parts = hashed.split('$');
  if (parts.length !== 4 || parts[0] !== PBKDF2_ALGORITHM) return null;
  const [, it, s, h] = parts as [string, string, string, string];
  if (!/^[1-9]\d{0,9}$/.test(it)) return null;
  const iterations = Number(it);
  const salt = base64UrlDecode(s);
  const hash = base64UrlDecode(h);
  if (!salt || !hash || salt.length < 8 || hash.length < 16) return null;
  return { iterations, salt, hash };
}

async function derive(plain: string, salt: Uint8Array, iterations: number, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(plain), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, bytes * 8);
  return new Uint8Array(bits);
}

export class Pbkdf2PasswordHasher implements PasswordHasher {
  readonly iterations: number;
  readonly maxIterations: number;

  constructor(options: PasswordHasherOptions = {}) {
    this.maxIterations = options.maxIterations ?? WORKERS_MAX_PBKDF2_ITERATIONS;
    this.iterations = options.iterations ?? Math.min(DEFAULT_PBKDF2_ITERATIONS, this.maxIterations);
    if (!Number.isInteger(this.iterations) || this.iterations < 10_000) {
      throw new RangeError(`auth.passwords.iterations must be an integer ≥ 10000 (got ${String(this.iterations)})`);
    }
    if (this.iterations > this.maxIterations) {
      throw new RangeError(
        `auth.passwords.iterations ${this.iterations} exceeds the PBKDF2 limit ${this.maxIterations} (Cloudflare Workers caps PBKDF2 at 100000)`,
      );
    }
  }

  async hash(plain: string): Promise<string> {
    if (plain.length > MAX_PASSWORD_LENGTH) throw new RangeError('password too long');
    const salt = randomBytes(SALT_BYTES);
    const hash = await derive(plain, salt, this.iterations, KEY_BYTES);
    return `${PBKDF2_ALGORITHM}$${this.iterations}$${base64UrlEncode(salt)}$${base64UrlEncode(hash)}`;
  }

  async verify(plain: string, hashed: string): Promise<boolean> {
    const parsed = parsePasswordHash(hashed);
    if (!parsed || parsed.iterations > this.maxIterations || plain.length > MAX_PASSWORD_LENGTH) {
      // Spend the same work as a real check so a malformed or missing hash is not a timing oracle.
      await this.fakeVerify(plain.slice(0, MAX_PASSWORD_LENGTH));
      return false;
    }
    const candidate = await derive(plain, parsed.salt, parsed.iterations, parsed.hash.length);
    return timingSafeEqual(candidate, parsed.hash);
  }

  needsRehash(hashed: string): boolean {
    const parsed = parsePasswordHash(hashed);
    if (!parsed) return true;
    return parsed.iterations < this.iterations || parsed.salt.length < SALT_BYTES || parsed.hash.length < KEY_BYTES;
  }

  /**
   * Does the work of one verification and returns false. Use it when the user
   * does not exist, so "no such account" costs the same time as "wrong password".
   */
  async fakeVerify(plain: string): Promise<false> {
    await derive(plain, new Uint8Array(SALT_BYTES), this.iterations, KEY_BYTES);
    return false;
  }
}

export interface PasswordPolicy {
  readonly minLength: number;
  /** Refuse passwords from the common-password list. Default false (only when true). */
  readonly rejectCommon?: boolean;
}

/** Translation keys a password may fail with. */
export type PasswordProblem = 'auth.password.too_short' | 'auth.password.too_long' | 'auth.password.too_common';

/**
 * Checks a new password against the app's policy. Length counts Unicode code
 * points; the common-password list applies only when `rejectCommon` is true.
 * Returns the translation keys of every problem (empty = acceptable).
 */
export function checkPassword(plain: string, policy: PasswordPolicy): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  const length = [...plain].length;
  if (length < policy.minLength) problems.push('auth.password.too_short');
  if (plain.length > MAX_PASSWORD_LENGTH) problems.push('auth.password.too_long');
  if (policy.rejectCommon === true && isCommonPassword(plain)) problems.push('auth.password.too_common');
  return problems;
}

export const passwordMessages = {
  es: {
    'auth.password.too_short': 'La contraseña debe tener al menos {min} caracteres.',
    'auth.password.too_long': 'La contraseña es demasiado larga.',
    'auth.password.too_common': 'Esa contraseña es demasiado común. Elige otra.',
  },
  en: {
    'auth.password.too_short': 'The password must be at least {min} characters.',
    'auth.password.too_long': 'The password is too long.',
    'auth.password.too_common': 'That password is too common. Choose another one.',
  },
} as const satisfies Record<'es' | 'en', Record<PasswordProblem, string>>;
