import type { Clock } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import { readTestPrincipal, type Principal } from '@solobrand/http';
import type { AuthConfig } from '../contracts.js';
import { randomToken, sha256Hex, timingSafeEqual } from '../crypto/index.js';

/** What a token's owner must provide to become a Principal. */
export interface TokenOwner {
  readonly id: number;
  readonly email: string;
  readonly email_verified_at: string | null;
}

/** The crypto primitives used; injectable so tests can prove both paths do the same work. */
export interface TokenCrypto {
  randomToken(bytes?: number): string;
  sha256Hex(value: string): Promise<string>;
  timingSafeEqual(a: string, b: string): boolean;
}

export const defaultTokenCrypto: TokenCrypto = { randomToken, sha256Hex, timingSafeEqual };

export interface TokenOptions {
  readonly db: Database;
  readonly config: Pick<AuthConfig, 'tokens'>;
  readonly clock?: Clock;
  /** Resolves the owner of a token; default reads `users`. Null = the user is gone. */
  readonly findUser?: (id: number) => Promise<TokenOwner | null>;
  readonly crypto?: TokenCrypto;
  /**
   * The `actingAs()` test hook, read before the bearer check. Default: http's
   * `readTestPrincipal`, which returns null unless the env has SOLOBRAND_TESTING=1
   * and the matching key. `false` turns it off.
   */
  readonly readTestPrincipal?: TestPrincipalReader | false;
}

export type TestPrincipalReader = (request: Request, env: Readonly<Record<string, unknown>>) => Principal | null;

export interface ResolvedTokenOptions {
  readonly db: Database;
  readonly config: Pick<AuthConfig, 'tokens'>;
  readonly clock: Clock;
  readonly findUser: (id: number) => Promise<TokenOwner | null>;
  readonly crypto: TokenCrypto;
  readonly readTestPrincipal: TestPrincipalReader | null;
}

const systemClock: Clock = { now: () => new Date() };

export function resolveOptions(options: TokenOptions): ResolvedTokenOptions {
  const { db } = options;
  return {
    db,
    config: options.config,
    clock: options.clock ?? systemClock,
    crypto: options.crypto ?? defaultTokenCrypto,
    readTestPrincipal: options.readTestPrincipal === false ? null : (options.readTestPrincipal ?? readTestPrincipal),
    findUser:
      options.findUser ??
      (async (id) => {
        const row = await db.first<{ id: number; email: string; email_verified_at: string | null }>(
          'SELECT id, email, email_verified_at FROM users WHERE id = ?',
          [id],
        );
        return row ? { id: Number(row.id), email: String(row.email), email_verified_at: row.email_verified_at ?? null } : null;
      }),
  };
}

/** Stored scopes → array of strings, or null if the column is corrupt. */
export function decodeScopes(raw: unknown): string[] | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every((s): s is string => typeof s === 'string')) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isPast(iso: string | null, now: Date): boolean {
  if (iso === null) return false;
  const t = Date.parse(iso);
  // An unreadable expiry is treated as expired: fail closed.
  return Number.isNaN(t) || t <= now.getTime();
}
