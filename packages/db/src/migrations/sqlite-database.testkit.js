// @ts-check
// Test-only fake of the `Database` contract over in-memory SQLite (better-sqlite3,
// a devDependency). Plain JS on purpose: tsc does not compile it into dist.
// Mirrors D1: foreign_keys ON, and `batch` is all-or-nothing.
import BetterSqlite3 from 'better-sqlite3';

/** @param {readonly unknown[] | undefined} params */
const bind = (params) => (params ?? []).map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));

export function sqliteDatabase() {
  const raw = new BetterSqlite3(':memory:');
  raw.pragma('foreign_keys = ON');
  /** @type {string[]} */
  const log = [];
  const db = {
    raw,
    log,
    /** @param {string} sql @param {readonly unknown[]} [params] */
    async select(sql, params) {
      log.push(sql);
      return raw.prepare(sql).all(...bind(params));
    },
    /** @param {string} sql @param {readonly unknown[]} [params] */
    async first(sql, params) {
      log.push(sql);
      return raw.prepare(sql).get(...bind(params)) ?? null;
    },
    /** @param {string} sql @param {readonly unknown[]} [params] */
    async execute(sql, params) {
      log.push(sql);
      const r = raw.prepare(sql).run(...bind(params));
      return { changes: r.changes, lastRowId: Number(r.lastInsertRowid) };
    },
    /** @param {readonly { sql: string; params?: readonly unknown[] }[]} statements */
    async batch(statements) {
      raw.transaction(() => {
        for (const s of statements) {
          log.push(s.sql);
          const st = raw.prepare(s.sql);
          if (st.reader) st.all(...bind(s.params));
          else st.run(...bind(s.params));
        }
      })();
    },
    table() {
      throw new Error('not used by the migrator');
    },
    /** Column names of a table. @param {string} table */
    columns(table) {
      return raw.prepare(`SELECT name FROM pragma_table_info(?)`).all(table).map((r) => /** @type {{name:string}} */ (r).name);
    },
    /** User tables. */
    tables() {
      return raw
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
        .all()
        .map((r) => /** @type {{name:string}} */ (r).name);
    },
    /** Index names of a table. @param {string} table */
    indexes(table) {
      return raw
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND name NOT LIKE 'sqlite_%' ORDER BY name`)
        .all(table)
        .map((r) => /** @type {{name:string}} */ (r).name);
    },
  };
  return db;
}
