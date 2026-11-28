/** The auth tables (DDL as the auth migrations describe them) over real SQLite. */
import { sqliteDb, type SqlDb } from './sqlite.js';

export const AUTH_SQL = [
  `CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT,
     password_hash TEXT NOT NULL DEFAULT '', email_verified_at TEXT, created_at TEXT, updated_at TEXT, auth_version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE sessions (id_hash TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
     csrf_hash TEXT, last_seen_at TEXT, expires_at TEXT, ip TEXT, user_agent TEXT, created_at TEXT, auth_version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE api_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, last_used_at TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE email_verifications (token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE password_resets (token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE auth_attempts (key TEXT NOT NULL UNIQUE, attempts INTEGER NOT NULL DEFAULT 0, reset_at TEXT NOT NULL)`,
];

export function authDb(): SqlDb {
  return sqliteDb(AUTH_SQL);
}
