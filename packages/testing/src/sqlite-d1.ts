/**
 * An in-memory D1 for Node tests: the `D1Database` interface over better-sqlite3.
 *
 * NODE ONLY (better-sqlite3 is native). It is loaded lazily by `createTestApp`
 * so a Worker bundle that imports `@solobrand/testing` never pulls it in; under
 * `@cloudflare/vitest-pool-workers` pass the real `env.DB` instead (see README).
 *
 * Behaves like D1 where tests can tell: foreign keys ON, booleans bound as 0/1,
 * `undefined` refused, `batch` all-or-nothing, errors prefixed `D1_ERROR:`.
 */
import BetterSqlite3 from 'better-sqlite3';

type SqliteDb = BetterSqlite3.Database;
type SqliteValue = string | number | bigint | Buffer | null;

function toSqlite(value: unknown, index: number): SqliteValue {
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new Error(`D1_TYPE_ERROR: Type '${typeof value}' not supported for value '${String(value)}' at position ${index + 1}`);
}

function d1Error(error: unknown): Error {
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code;
    return new Error(`D1_ERROR: ${error.message}${typeof code === 'string' ? `: ${code}` : ''}`, { cause: error });
  }
  return new Error(`D1_ERROR: ${String(error)}`);
}

function meta(changes: number, lastRowId: number, started: number): D1Meta & Record<string, unknown> {
  return {
    duration: Date.now() - started,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  };
}

class SqlitePreparedStatement implements D1PreparedStatement {
  constructor(
    private readonly db: SqliteDb,
    readonly sql: string,
    readonly params: readonly SqliteValue[] = [],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqlitePreparedStatement(this.db, this.sql, values.map(toSqlite));
  }

  /** Runs synchronously (used by `batch` inside a transaction). */
  execute<T>(): D1Result<T> {
    const started = Date.now();
    try {
      const statement = this.db.prepare(this.sql);
      if (statement.reader) {
        const results = statement.all(...this.params) as T[];
        return { success: true, meta: meta(0, 0, started), results };
      }
      const info = statement.run(...this.params);
      return { success: true, meta: meta(info.changes, Number(info.lastInsertRowid), started), results: [] };
    } catch (error) {
      throw d1Error(error);
    }
  }

  first<T = unknown>(colName: string): Promise<T | null>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  async first<T>(colName?: string): Promise<T | null> {
    const row = this.execute<Record<string, unknown>>().results[0];
    if (row === undefined) return null;
    if (colName === undefined) return row as T;
    if (!(colName in row)) throw new Error(`D1_COLUMN_NOTFOUND: Column not found (${colName})`);
    return row[colName] as T;
  }

  async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.execute<T>();
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.execute<T>();
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>;
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>;
  async raw<T>(options?: { columnNames?: boolean }): Promise<[string[], ...T[]] | T[]> {
    try {
      const statement = this.db.prepare(this.sql);
      if (!statement.reader) {
        statement.run(...this.params);
        return options?.columnNames === true ? [[]] : [];
      }
      const rows = statement.raw(true).all(...this.params) as T[];
      if (options?.columnNames === true) return [statement.columns().map((c) => c.name), ...rows];
      return rows;
    } catch (error) {
      throw d1Error(error);
    }
  }
}

export class SqliteD1Database implements D1Database {
  readonly sqlite: SqliteDb;

  constructor(filename = ':memory:') {
    this.sqlite = new BetterSqlite3(filename);
    this.sqlite.pragma('foreign_keys = ON');
  }

  prepare(query: string): D1PreparedStatement {
    return new SqlitePreparedStatement(this.sqlite, query);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const own = statements.map((s) => {
      if (!(s instanceof SqlitePreparedStatement)) throw new Error('D1_ERROR: statement from another database');
      return s;
    });
    const run = this.sqlite.transaction(() => own.map((s) => s.execute<T>()));
    return run();
  }

  async exec(query: string): Promise<D1ExecResult> {
    const started = Date.now();
    const count = query.split(';').filter((part) => part.trim() !== '').length;
    try {
      this.sqlite.exec(query);
    } catch (error) {
      throw d1Error(error);
    }
    return { count, duration: Date.now() - started };
  }

  withSession(_constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint): D1DatabaseSession {
    return {
      prepare: (query: string) => this.prepare(query),
      batch: <T>(statements: D1PreparedStatement[]) => this.batch<T>(statements),
      getBookmark: () => null,
    };
  }

  async dump(): Promise<ArrayBuffer> {
    throw new Error('D1_ERROR: dump() is not supported');
  }

  close(): void {
    this.sqlite.close();
  }
}

/** A fresh, empty, in-memory D1 (one per test). */
export function createSqliteD1(): SqliteD1Database {
  return new SqliteD1Database();
}
