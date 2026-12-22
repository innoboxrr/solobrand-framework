import { AppError, err, ok, type Result } from '@solobrand/core';
import type { IssuedToken, TokenManager } from '../contracts.js';
import { revokeOAuthSubject } from '../oauth/schema.js';
import { formatToken } from './format.js';
import { API_TOKENS_TABLE } from './migration.js';
import { decodeScopes, resolveOptions, type ResolvedTokenOptions, type TokenOptions } from './shared.js';

export const MAX_TOKEN_NAME = 100;
export const MAX_TTL_DAYS = 3650;
const DAY_MS = 86_400_000;

export interface TokenSummary {
  id: number;
  name: string;
  scopes: readonly string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
}

function invalid(field: string, key: string, params?: Record<string, string | number>): AppError {
  return new AppError('validation_failed', 'errors.validation_failed', {
    errors: { [field]: [key] },
    ...(params ? { params } : {}),
  });
}

/**
 * Sanctum-like personal access tokens over D1.
 * The plain token `<prefix><id>_<secret>` is returned once by `issue`; only
 * SHA-256(secret) is stored.
 */
export class DbTokenManager implements TokenManager {
  private readonly o: ResolvedTokenOptions;

  constructor(options: TokenOptions) {
    this.o = resolveOptions(options);
  }

  /** Validates the requested scopes against the declared ones. `*` only if declared. */
  checkScopes(scopes: readonly string[]): Result<string[]> {
    const declared = new Set(this.o.config.tokens.scopes);
    if (!Array.isArray(scopes)) return err(invalid('scopes', 'auth.tokens.scope_invalid'));
    const out: string[] = [];
    for (const scope of scopes) {
      if (typeof scope !== 'string' || scope.length === 0) return err(invalid('scopes', 'auth.tokens.scope_invalid'));
      if (!declared.has(scope)) return err(invalid('scopes', 'auth.tokens.scope_undeclared', { scope }));
      if (!out.includes(scope)) out.push(scope);
    }
    return ok(out);
  }

  async issue(userId: number, name: string, scopes: readonly string[], ttlDays?: number | null): Promise<Result<IssuedToken>> {
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed.length === 0) return err(invalid('name', 'auth.tokens.name_required'));
    if (trimmed.length > MAX_TOKEN_NAME) return err(invalid('name', 'auth.tokens.name_too_long'));

    const checked = this.checkScopes(scopes);
    if (!checked.ok) return checked;

    const ttl = ttlDays === undefined ? this.o.config.tokens.defaultTtlDays : ttlDays;
    if (ttl !== null && (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_DAYS)) {
      return err(invalid('ttl', 'auth.tokens.ttl_invalid'));
    }

    if (!Number.isSafeInteger(userId) || (await this.o.findUser(userId)) === null) {
      return err(new AppError('not_found', 'auth.tokens.user_not_found'));
    }

    const now = this.o.clock.now();
    const expiresAt = ttl === null ? null : new Date(now.getTime() + ttl * DAY_MS).toISOString();
    const secret = this.o.crypto.randomToken(32);
    const hash = await this.o.crypto.sha256Hex(secret);

    const { lastRowId } = await this.o.db.execute(
      `INSERT INTO ${API_TOKENS_TABLE} (user_id, name, token_hash, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, trimmed, hash, JSON.stringify(checked.value), expiresAt, now.toISOString()],
    );
    if (lastRowId === null) throw new AppError('internal');

    return ok({
      id: lastRowId,
      plainText: formatToken(this.o.config.tokens.prefix, lastRowId, secret),
      scopes: checked.value,
      expiresAt,
    });
  }

  /** Only the owner can revoke; effective on the very next request. */
  async revoke(userId: number, tokenId: number): Promise<boolean> {
    const { changes } = await this.o.db.execute(
      `UPDATE ${API_TOKENS_TABLE} SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
      [this.o.clock.now().toISOString(), tokenId, userId],
    );
    return changes > 0;
  }

  /** Revokes every live token of a user (password reset, account deletion) and ends their OAuth connections. Returns how many tokens. */
  async revokeAll(userId: number): Promise<number> {
    const now = this.o.clock.now();
    const { changes } = await this.o.db.execute(
      `UPDATE ${API_TOKENS_TABLE} SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
      [now.toISOString(), userId],
    );
    await revokeOAuthSubject(this.o.db, 'user', userId, now);
    return changes;
  }

  /** The user's non-revoked tokens, newest first. Never the hash. */
  async list(userId: number): Promise<readonly TokenSummary[]> {
    const rows = await this.o.db.select<{ id: number; name: string; scopes: string; last_used_at: string | null; expires_at: string | null }>(
      `SELECT id, name, scopes, last_used_at, expires_at FROM ${API_TOKENS_TABLE} WHERE user_id = ? AND revoked_at IS NULL ORDER BY id DESC`,
      [userId],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      scopes: decodeScopes(r.scopes) ?? [],
      lastUsedAt: r.last_used_at ?? null,
      expiresAt: r.expires_at ?? null,
    }));
  }
}

export function createTokenManager(options: TokenOptions): DbTokenManager {
  return new DbTokenManager(options);
}
