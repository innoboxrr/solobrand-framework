/**
 * AUD-29: what nobody can use any more leaves the database, so D1 does not grow
 * toward its cap one guess (three `auth_attempts` rows) at a time.
 *
 * Run it from the app's cron (`scheduled` in the Worker): `ctx.waitUntil(pruneAuth(app))`.
 * Everything it deletes is already refused on read; pruning changes no answer.
 */
import type { Application, Clock } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import type { AuthConfig } from './contracts.js';
import { pruneOAuthTables } from './oauth/schema.js';
import { authTokens } from './provider/tokens.js';

export interface PruneResult {
  /** Idle, absolutely expired, or minted for a credential that changed since (AUD-23). */
  readonly sessions: number;
  /** Throttle windows and known-device rows whose window ended. */
  readonly attempts: number;
  /** Verification and reset links that were used or expired. */
  readonly links: number;
  /** OAuth connections, codes and tokens that ended, and clients nobody ever connected. */
  readonly oauth: number;
}

export const PRUNE_SQL = {
  sessions: 'DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ?',
  staleSessions: 'DELETE FROM sessions WHERE auth_version <> COALESCE((SELECT u.auth_version FROM users u WHERE u.id = sessions.user_id), -1)',
  attempts: 'DELETE FROM auth_attempts WHERE reset_at <= ?',
  verifications: 'DELETE FROM email_verifications WHERE used_at IS NOT NULL OR expires_at <= ?',
  resets: 'DELETE FROM password_resets WHERE used_at IS NOT NULL OR expires_at <= ?',
} as const;

/** Prunes the auth tables over `db`. Returns how many rows each group lost. */
export async function pruneAuthTables(db: Database, options: { readonly clock: Clock; readonly config: Pick<AuthConfig, 'session'> }): Promise<PruneResult> {
  const now = options.clock.now();
  const nowIso = now.toISOString();
  const idleCutoff = new Date(now.getTime() - options.config.session.idleMinutes * 60_000).toISOString();
  const sessions = (await db.execute(PRUNE_SQL.sessions, [nowIso, idleCutoff])).changes + (await db.execute(PRUNE_SQL.staleSessions)).changes;
  const attempts = (await db.execute(PRUNE_SQL.attempts, [nowIso])).changes;
  const links = (await db.execute(PRUNE_SQL.verifications, [nowIso])).changes + (await db.execute(PRUNE_SQL.resets, [nowIso])).changes;
  const oauth = await pruneOAuthTables(db, now);
  return { sessions, attempts, links, oauth };
}

/** `pruneAuthTables` with the app's database, auth config and clock (boots the app first; idempotent). */
export async function pruneAuth(app: Pick<Application, 'make' | 'clock' | 'boot'>): Promise<PruneResult> {
  await app.boot();
  return pruneAuthTables(app.make(dbTokens.database), { clock: app.clock, config: app.make(authTokens.config) });
}
