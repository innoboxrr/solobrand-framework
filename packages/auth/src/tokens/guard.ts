import type { HttpContext, Principal } from '@solobrand/http';
import type { Guard } from '../contracts.js';
import { bearerToken, parseToken } from './format.js';
import { API_TOKENS_TABLE } from './migration.js';
import { decodeScopes, isPast, resolveOptions, type ResolvedTokenOptions, type TokenOptions } from './shared.js';

/** `last_used_at` is written at most once per this interval. */
export const TOUCH_INTERVAL_MS = 60_000;

/** Compared against when the id is unknown, so a miss costs the same as a wrong secret. */
const DUMMY_HASH = '0'.repeat(64);

type TokenRow = {
  id: number;
  user_id: number;
  token_hash: string;
  scopes: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
};

/**
 * The `token` guard: `Authorization: Bearer <prefix><id>_<secret>` only.
 * Lookup by id, then a constant-time compare of SHA-256(secret). Revocation
 * and expiry are checked on every request. Never throws for a bad credential.
 */
export class TokenGuard implements Guard {
  readonly name = 'token' as const;
  private readonly o: ResolvedTokenOptions;

  constructor(options: TokenOptions) {
    this.o = resolveOptions(options);
  }

  async authenticate(ctx: HttpContext): Promise<Principal | null> {
    // API tokens off (app.json `auth.api_tokens: false`): no bearer token signs anyone in (P24-249).
    if (this.o.config.tokens.enabled === false) return null;
    const acting = this.actingAs(ctx);
    if (acting !== null) return acting;

    const plain = bearerToken(ctx.request);
    if (plain === null) return null;
    const parsed = parseToken(plain, this.o.config.tokens.prefix);

    // Same work whether or not the token parses or the id exists.
    const presented = await this.o.crypto.sha256Hex(parsed?.secret ?? plain);
    const row = parsed
      ? await this.o.db.first<TokenRow>(
          `SELECT id, user_id, token_hash, scopes, last_used_at, expires_at, revoked_at FROM ${API_TOKENS_TABLE} WHERE id = ?`,
          [parsed.id],
        )
      : null;
    const matches = this.o.crypto.timingSafeEqual(presented, typeof row?.token_hash === 'string' ? row.token_hash : DUMMY_HASH);
    if (row === null || !matches) return null;

    const now = this.o.clock.now();
    if (row.revoked_at !== null && row.revoked_at !== undefined) return null;
    if (isPast(row.expires_at ?? null, now)) return null;

    const stored = decodeScopes(row.scopes);
    if (stored === null) return null;

    const user = await this.o.findUser(Number(row.user_id));
    if (user === null || Number(user.id) !== Number(row.user_id)) return null;

    // A scope removed from the config stops working at once, `*` included.
    const declared = new Set(this.o.config.tokens.scopes);
    const scopes = stored.filter((s) => declared.has(s));

    await this.touch(Number(row.id), row.last_used_at ?? null, now);

    return {
      id: Number(user.id),
      email: user.email,
      emailVerifiedAt: user.email_verified_at,
      via: 'token',
      scopes,
    };
  }

  /**
   * The `actingAs()` hook: only a `via: 'token'` principal counts here (a session
   * one is the session guard's), and its scopes are cut to the declared ones.
   * Null — and so the real bearer check — unless the env enables the hook.
   */
  private actingAs(ctx: HttpContext): Principal | null {
    const reader = this.o.readTestPrincipal;
    if (reader === null) return null;
    const env = (ctx.app as { env?: Readonly<Record<string, unknown>> } | undefined)?.env ?? {};
    const principal = reader(ctx.request, env);
    if (principal === null || principal.via !== 'token') return null;
    const declared = new Set(this.o.config.tokens.scopes);
    const scopes = principal.scopes === '*' ? (declared.has('*') ? ['*'] : []) : principal.scopes.filter((s) => declared.has(s));
    return { ...principal, scopes };
  }

  private async touch(id: number, lastUsedAt: string | null, now: Date): Promise<void> {
    const last = lastUsedAt === null ? Number.NaN : Date.parse(lastUsedAt);
    if (!Number.isNaN(last) && now.getTime() - last < TOUCH_INTERVAL_MS) return;
    const threshold = new Date(now.getTime() - TOUCH_INTERVAL_MS).toISOString();
    // The WHERE makes concurrent requests write at most once per interval.
    await this.o.db.execute(
      `UPDATE ${API_TOKENS_TABLE} SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at <= ?)`,
      [now.toISOString(), id, threshold],
    );
  }
}

export function createTokenGuard(options: TokenOptions): TokenGuard {
  return new TokenGuard(options);
}
