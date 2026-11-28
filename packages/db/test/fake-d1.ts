/**
 * A D1Database stand-in over Node's built-in in-memory SQLite (`node:sqlite`), for tests only.
 * It implements the part of the D1 API that `createDatabase` uses: prepare/bind/all/first/run/batch.
 */
import { DatabaseSync } from 'node:sqlite';

type Bound = string | number | null;

class FakeStatement {
  constructor(
    private readonly sqlite: DatabaseSync,
    readonly sql: string,
    readonly params: Bound[] = [],
    private readonly log: string[],
  ) {}

  bind(...params: unknown[]): FakeStatement {
    for (const p of params) {
      if (!(p === null || typeof p === 'string' || typeof p === 'number')) {
        throw new Error(`D1_TYPE_ERROR: Type '${typeof p}' not supported for value '${String(p)}'`);
      }
    }
    return new FakeStatement(this.sqlite, this.sql, params as Bound[], this.log);
  }

  async all<T>(): Promise<{ results: T[]; success: true; meta: Record<string, unknown> }> {
    this.log.push(this.sql);
    const rows = this.sqlite.prepare(this.sql).all(...this.params) as T[];
    return { results: rows.map((r) => ({ ...r })), success: true, meta: {} };
  }

  async first<T>(): Promise<T | null> {
    this.log.push(this.sql);
    const row = this.sqlite.prepare(this.sql).get(...this.params) as T | undefined;
    return row ? ({ ...row } as T) : null;
  }

  runSync(): { results: []; success: true; meta: { changes: number; last_row_id: number } } {
    this.log.push(this.sql);
    const r = this.sqlite.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }

  async run(): Promise<{ results: []; success: true; meta: { changes: number; last_row_id: number } }> {
    return this.runSync();
  }
}

export interface FakeD1 {
  readonly d1: D1Database;
  readonly sqlite: DatabaseSync;
  /** Every SQL string sent, in order. */
  readonly log: string[];
}

export function createFakeD1(schema = ''): FakeD1 {
  const sqlite = new DatabaseSync(':memory:');
  if (schema) sqlite.exec(schema);
  const log: string[] = [];
  const fake = {
    prepare: (sql: string) => new FakeStatement(sqlite, sql, [], log),
    async batch(statements: FakeStatement[]) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((s) => s.runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
  return { d1: fake as unknown as D1Database, sqlite, log };
}
