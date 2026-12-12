/** Test fixtures for the accounts + provider sub-front: real SQLite behind the Database contract. */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createTranslator, fakeClock, type FakeClock, type Translator } from '@solobrand/core';
import type { Database, Primitive, Row } from '@solobrand/db';
import type { AuthConfig, PasswordHasher } from '../contracts.js';
import { passwordMessages } from '../passwords/index.js';
import { tokenMessages } from '../tokens/index.js';
import { DatabaseAccountService } from './service.js';
import { accountMessages } from './messages.js';
import { memoryMailer, type MemoryMailer } from './mailers.js';

/** The DDL the auth migrations describe (the real Blueprint → SQL is the db front's). */
export const AUTH_SCHEMA_SQL = [
  `CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT,
     password_hash TEXT NOT NULL, email_verified_at TEXT, created_at TEXT, updated_at TEXT, auth_version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE sessions (id_hash TEXT PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
     csrf_hash TEXT, last_seen_at TEXT, expires_at TEXT, ip TEXT, user_agent TEXT, created_at TEXT, auth_version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE api_tokens (id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL,
     last_used_at TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE email_verifications (token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE password_resets (token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL)`,
  `CREATE TABLE auth_attempts (key TEXT NOT NULL UNIQUE, attempts INTEGER NOT NULL DEFAULT 0, reset_at TEXT NOT NULL)`,
];

export interface TestDb extends Database {
  readonly raw: DatabaseSync;
}

export function sqliteDb(): TestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  for (const sql of AUTH_SCHEMA_SQL) raw.exec(sql);
  const bind = (params: readonly Primitive[]) => params.map((p) => (typeof p === 'boolean' ? Number(p) : p));
  return {
    raw,
    async select<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return raw.prepare(sql).all(...bind(params)) as unknown as T[];
    },
    async first<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return (raw.prepare(sql).get(...bind(params)) as T | undefined) ?? null;
    },
    async execute(sql: string, params: readonly Primitive[] = []) {
      const r = raw.prepare(sql).run(...bind(params));
      return { changes: Number(r.changes), lastRowId: r.lastInsertRowid === undefined ? null : Number(r.lastInsertRowid) };
    },
    async batch(statements) {
      raw.exec('BEGIN');
      try {
        for (const s of statements) raw.prepare(s.sql).run(...bind(s.params ?? []));
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    table() {
      throw new Error('the accounts sub-front uses raw SQL only');
    },
  };
}

/** One call the code made on the database, in order. */
export interface DbCall {
  readonly kind: 'select' | 'first' | 'execute' | 'batch';
  readonly sql: string;
}

/**
 * The same SQLite, but every call waits a real (pseudo-random, seeded) few
 * milliseconds before AND after it runs, like a D1 round trip. The plain fixture
 * resolves synchronously, so two flows started with `Promise.all` barely
 * interleave and races hide; with this they interleave between every statement.
 * Each statement itself stays atomic, as on D1. `calls` records what ran.
 */
export function withLatency(db: TestDb, options: { maxMs?: number; seed?: number } = {}): TestDb & { readonly calls: DbCall[] } {
  const maxMs = options.maxMs ?? 4;
  let state = options.seed ?? 1;
  const nextMs = (): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state % (maxMs + 1);
  };
  const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, nextMs()));
  const calls: DbCall[] = [];
  const slow = async <T,>(kind: DbCall['kind'], sql: string, run: () => Promise<T>): Promise<T> => {
    calls.push({ kind, sql });
    await pause();
    const out = await run();
    await pause();
    return out;
  };
  const wrapped: TestDb & { readonly calls: DbCall[] } = {
    raw: db.raw,
    calls,
    select: (sql, params) => slow('select', sql, () => db.select(sql, params)),
    first: (sql, params) => slow('first', sql, () => db.first(sql, params)),
    execute: (sql, params) => slow('execute', sql, () => db.execute(sql, params)),
    batch: (statements) => slow('batch', statements.map((x) => x.sql).join(' ; '), () => db.batch(statements)),
    table: (name) => db.table(name),
  };
  return wrapped;
}

/**
 * A hasher whose `verify` of one password can be held mid-flight: `hold(plain)`
 * gives `entered` (resolves once a verify of `plain` started) and `release()`.
 * That pins a race exactly where it hurts: after the password was checked and
 * before the caller acts on it.
 */
export class GatedHasher implements PasswordHasher {
  private gate: { plain: string; entered: () => void; release: Promise<void> } | null = null;
  async hash(plain: string): Promise<string> {
    return `fake$${plain}`;
  }
  async verify(plain: string, hashed: string): Promise<boolean> {
    const matches = hashed === `fake$${plain}` || hashed === `weak$${plain}`;
    const gate = this.gate;
    if (gate !== null && gate.plain === plain) {
      this.gate = null;
      gate.entered();
      await gate.release;
    }
    return matches;
  }
  needsRehash(hashed: string): boolean {
    return hashed.startsWith('weak$');
  }
  hold(plain: string): { entered: Promise<void>; release: () => void } {
    let entered: () => void = () => undefined;
    let release: () => void = () => undefined;
    const enteredP = new Promise<void>((r) => (entered = r));
    const releaseP = new Promise<void>((r) => (release = r));
    this.gate = { plain, entered, release: releaseP };
    return { entered: enteredP, release };
  }
}

/** A cheap, deterministic hasher that counts the work it is asked to do. */
export class CountingHasher implements PasswordHasher {
  hashes = 0;
  verifies = 0;
  /** Hashes starting with this prefix report `needsRehash`. */
  weakPrefix = 'weak$';
  async hash(plain: string): Promise<string> {
    this.hashes++;
    return `fake$${plain}`;
  }
  async verify(plain: string, hashed: string): Promise<boolean> {
    this.verifies++;
    return hashed === `fake$${plain}` || hashed === `${this.weakPrefix}${plain}`;
  }
  needsRehash(hashed: string): boolean {
    return hashed.startsWith(this.weakPrefix);
  }
}

export const testConfig: AuthConfig = {
  session: { cookie: '__Host-sb_session', idleMinutes: 120, absoluteDays: 30, sameSite: 'Lax' },
  tokens: { enabled: true, scopes: ['posts:read', 'posts:write'], defaultTtlDays: 90, prefix: 'sb_' },
  passwords: { minLength: 12, rejectCommon: true, iterations: 10_000 },
  verification: { required: true, ttlMinutes: 60 },
  reset: { ttlMinutes: 60 },
  throttle: { maxAttempts: 5, decaySeconds: 900 },
  appUrl: 'https://app.example.com',
};

export function testTranslator(locale = 'en'): Translator {
  const t = createTranslator(locale);
  for (const loc of ['es', 'en'] as const) {
    t.add(loc, accountMessages[loc]);
    t.add(loc, passwordMessages[loc]);
    t.add(loc, tokenMessages[loc]);
  }
  return t;
}

export interface Harness {
  readonly db: TestDb;
  readonly hasher: PasswordHasher;
  readonly mailer: MemoryMailer;
  readonly clock: FakeClock;
  readonly accounts: DatabaseAccountService;
  readonly events: { event: string; payload: unknown }[];
}

export function harness(options: { hasher?: PasswordHasher; config?: Partial<AuthConfig>; locale?: string; db?: TestDb } = {}): Harness {
  const db = options.db ?? sqliteDb();
  const hasher = options.hasher ?? new CountingHasher();
  const mailer = memoryMailer();
  const clock = fakeClock('2026-11-28T10:00:00.000Z');
  const events: { event: string; payload: unknown }[] = [];
  const accounts = new DatabaseAccountService({
    db,
    hasher,
    mailer,
    clock,
    config: { ...testConfig, ...options.config },
    i18n: testTranslator(options.locale),
    events: {
      on: () => () => undefined,
      emit: async (event, payload) => {
        events.push({ event, payload });
      },
    },
  });
  return { db, hasher, mailer, clock, accounts, events };
}

/** The `token` query parameter of the last link mailed to `to`. */
export function tokenFromMail(mailer: MemoryMailer, to: string): string {
  const mail = mailer.last(to);
  if (!mail) throw new Error(`no mail to ${to}`);
  const match = /token=([A-Za-z0-9_-]+)/.exec(mail.text);
  if (!match?.[1]) throw new Error('no token in mail');
  return match[1];
}

export const GOOD_PASSWORD = 'correct horse battery staple';

describe('fixtures', () => {
  it('builds the auth schema', async () => {
    const db = sqliteDb();
    expect(await db.select("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).toHaveLength(6);
  });
});
