/**
 * The tables of the app's OAuth 2.1 authorization server. Created on first use (like the action
 * tables): no migration for the app to list. Every secret (code, access token, refresh token) is
 * stored only as its SHA-256.
 *
 *   sb_oauth_clients  who registered (RFC 7591): public clients only, no secret
 *   sb_oauth_grants   one «yes» of one person to one client: scopes, resource, revocation
 *   sb_oauth_codes    authorization codes: single use, seconds to live, bound to the PKCE challenge
 *   sb_oauth_tokens   access and refresh tokens of a grant; a refresh token is spent by its use
 */
import type { Database } from '@solobrand/db';

export const OAUTH_CLIENTS_TABLE = 'sb_oauth_clients';
export const OAUTH_GRANTS_TABLE = 'sb_oauth_grants';
export const OAUTH_CODES_TABLE = 'sb_oauth_codes';
export const OAUTH_TOKENS_TABLE = 'sb_oauth_tokens';

const DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS ${OAUTH_CLIENTS_TABLE} (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS ${OAUTH_CLIENTS_TABLE}_unused ON ${OAUTH_CLIENTS_TABLE} (used_at, created_at)`,
  `CREATE TABLE IF NOT EXISTS ${OAUTH_GRANTS_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT NOT NULL,
    subject_kind TEXT NOT NULL,
    subject_id INTEGER NOT NULL,
    auth_version INTEGER NOT NULL,
    scopes TEXT NOT NULL,
    resource TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS ${OAUTH_GRANTS_TABLE}_subject ON ${OAUTH_GRANTS_TABLE} (subject_kind, subject_id)`,
  `CREATE TABLE IF NOT EXISTS ${OAUTH_CODES_TABLE} (
    code_hash TEXT PRIMARY KEY NOT NULL,
    grant_id INTEGER NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS ${OAUTH_TOKENS_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    grant_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    scopes TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS ${OAUTH_TOKENS_TABLE}_grant ON ${OAUTH_TOKENS_TABLE} (grant_id)`,
];

const ready = new WeakSet<object>();

/** Creates the tables once per database object (per isolate). */
export async function ensureOAuthTables(db: Database): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of DDL) await db.execute(sql);
  ready.add(db);
}

/** Ends every OAuth connection of a person (deactivated, blocked). Returns how many were live. */
export async function revokeOAuthSubject(db: Database, kind: 'user' | 'buyer', subjectId: number, now: Date): Promise<number> {
  await ensureOAuthTables(db);
  return (await db.execute(`UPDATE ${OAUTH_GRANTS_TABLE} SET revoked_at = ? WHERE subject_kind = ? AND subject_id = ? AND revoked_at IS NULL`, [now.getTime(), kind, subjectId])).changes;
}

/** A client nobody ever said yes to is forgotten after this. */
export const OAUTH_UNUSED_CLIENT_HOURS = 24;
/** A client whose every connection ended is forgotten this long after its last yes. */
export const OAUTH_IDLE_CLIENT_DAYS = 180;

/** What nobody can use any more leaves the database (daily cron, `pruneAuth`). Returns rows deleted. */
export async function pruneOAuthTables(db: Database, now: Date): Promise<number> {
  await ensureOAuthTables(db);
  const t = now.getTime();
  let n = 0;
  const run = async (sql: string, params: readonly number[]): Promise<void> => {
    n += (await db.execute(sql, params)).changes;
  };
  await run(`DELETE FROM ${OAUTH_GRANTS_TABLE} WHERE expires_at <= ? OR revoked_at IS NOT NULL`, [t]);
  // A spent refresh token is kept until it would have expired: its reuse must still be recognised.
  await run(`DELETE FROM ${OAUTH_TOKENS_TABLE} WHERE expires_at <= ? OR grant_id NOT IN (SELECT id FROM ${OAUTH_GRANTS_TABLE})`, [t]);
  await run(`DELETE FROM ${OAUTH_CODES_TABLE} WHERE expires_at <= ? OR grant_id NOT IN (SELECT id FROM ${OAUTH_GRANTS_TABLE})`, [t]);
  // A grant whose code was never exchanged (or whose refresh token lapsed) has nothing left to use.
  await run(
    `DELETE FROM ${OAUTH_GRANTS_TABLE} WHERE created_at <= ? AND id NOT IN (SELECT grant_id FROM ${OAUTH_TOKENS_TABLE}) AND id NOT IN (SELECT grant_id FROM ${OAUTH_CODES_TABLE})`,
    [t - 3_600_000],
  );
  await run(`DELETE FROM ${OAUTH_CLIENTS_TABLE} WHERE (used_at IS NULL AND created_at <= ?) OR (used_at <= ? AND id NOT IN (SELECT client_id FROM ${OAUTH_GRANTS_TABLE}))`, [
    t - OAUTH_UNUSED_CLIENT_HOURS * 3_600_000,
    t - OAUTH_IDLE_CLIENT_DAYS * 86_400_000,
  ]);
  return n;
}
