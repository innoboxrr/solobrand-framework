/** Test fixtures: a real SQLite (node:sqlite) behind the Database contract, and a fake HttpContext. */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { Application, Container } from '@solobrand/core';
import type { Database, Primitive, Row } from '@solobrand/db';
import type { HttpContext, Method } from '@solobrand/http';

export const SCHEMA_SQL = [
  'CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, email_verified_at TEXT, created_at TEXT)',
  `CREATE TABLE api_tokens (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL,
     last_used_at TEXT, expires_at TEXT, revoked_at TEXT, created_at TEXT NOT NULL)`,
];

export interface TestDb extends Database {
  readonly raw: DatabaseSync;
  readonly log: { sql: string; params: readonly Primitive[] }[];
}

export function sqliteDb(options: { foreignKeys?: boolean } = {}): TestDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`PRAGMA foreign_keys = ${options.foreignKeys === false ? 'OFF' : 'ON'}`);
  for (const sql of SCHEMA_SQL) raw.exec(sql);
  const log: { sql: string; params: readonly Primitive[] }[] = [];
  const bind = (params: readonly Primitive[]) => params.map((p) => (typeof p === 'boolean' ? Number(p) : p));
  const db: TestDb = {
    raw,
    log,
    async select<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      log.push({ sql, params });
      return raw.prepare(sql).all(...bind(params)) as unknown as T[];
    },
    async first<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      log.push({ sql, params });
      return (raw.prepare(sql).get(...bind(params)) as T | undefined) ?? null;
    },
    async execute(sql: string, params: readonly Primitive[] = []) {
      log.push({ sql, params });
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
      throw new Error('not used by the tokens sub-front');
    },
  };
  return db;
}

export function addUser(db: TestDb, email = 'ana@example.com'): number {
  const r = db.raw.prepare('INSERT INTO users (email, name, email_verified_at, created_at) VALUES (?, ?, ?, ?)').run(email, 'Ana', null, '2026-01-01T00:00:00.000Z');
  return Number(r.lastInsertRowid);
}

export function fakeCtx(init: { headers?: Record<string, string>; url?: string; method?: Method; user?: HttpContext['user']; env?: Record<string, unknown> } = {}): HttpContext {
  const url = new URL(init.url ?? 'https://app.example.com/api/things');
  const request = new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {} });
  return {
    request,
    url,
    method: init.method ?? 'GET',
    params: {},
    query: url.searchParams,
    app: { env: init.env ?? {} } as unknown as Application,
    container: {} as Container,
    execution: { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext,
    user: init.user ?? null,
    locals: new Map(),
    body: async () => ({}),
    ip: null,
  };
}

export class TestClock {
  constructor(public current: Date = new Date('2026-11-28T12:00:00.000Z')) {}
  now(): Date {
    return new Date(this.current.getTime());
  }
  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

describe('fixtures', () => {
  it('runs SQL against an in-memory database', async () => {
    const db = sqliteDb();
    const id = addUser(db);
    expect(await db.first('SELECT email FROM users WHERE id = ?', [id])).toEqual({ email: 'ana@example.com' });
  });
});
