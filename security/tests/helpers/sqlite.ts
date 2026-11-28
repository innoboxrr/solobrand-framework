/** A real SQLite (node:sqlite, tests only) behind the @solobrand/db `Database` contract. */
import { DatabaseSync } from 'node:sqlite';
import type { Database, Primitive, Row } from '@solobrand/db';

export interface SqlDb extends Database {
  readonly raw: DatabaseSync;
  readonly log: { sql: string; params: readonly Primitive[] }[];
}

const bind = (params: readonly unknown[]) =>
  params.map((p) => (typeof p === 'boolean' ? Number(p) : p)) as (string | number | null)[];

export function sqliteDb(schema: readonly string[] = []): SqlDb {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  for (const sql of schema) raw.exec(sql);
  const log: { sql: string; params: readonly Primitive[] }[] = [];
  return {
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
      throw new Error('sqliteDb: the query builder is @solobrand/db, not this fake');
    },
  };
}

/** The `lookup` a FormRequest hands to the validator for unique/exists, over real SQLite. */
export function lookupOver(db: SqlDb): (sql: string, params: readonly unknown[]) => Promise<number> {
  return async (sql, params) => {
    const row = db.raw.prepare(sql).get(...bind(params)) as Record<string, unknown> | undefined;
    return Number(row ? Object.values(row)[0] : 0);
  };
}
