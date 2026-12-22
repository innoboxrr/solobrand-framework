import { AppError } from '@solobrand/core';
import type { Database, Primitive, QueryBuilder, Row } from '../contracts.js';
import { Builder } from '../query/builder.js';

/** D1 has no boolean type: bind true/false as 1/0. Anything that is not a primitive is refused. */
export function bindable(params: readonly Primitive[] | undefined): (string | number | null)[] {
  if (!params) return [];
  return params.map((p) => {
    if (p === null || typeof p === 'string') return p;
    if (typeof p === 'number') {
      if (!Number.isFinite(p)) throw new AppError('internal', 'db.errors.invalid_value');
      return p;
    }
    if (typeof p === 'boolean') return p ? 1 : 0;
    throw new AppError('internal', 'db.errors.unsupported_value');
  });
}

/** Constraint failures become stable AppErrors; the raw message (table/column names) is not exposed. */
export function mapDriverError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('UNIQUE constraint failed')) return new AppError('conflict', 'db.errors.unique_violation');
  if (message.includes('FOREIGN KEY constraint failed')) return new AppError('conflict', 'db.errors.foreign_key_violation');
  return error;
}

async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw mapDriverError(error);
  }
}

class D1DatabaseAdapter implements Database {
  constructor(private readonly d1: D1Database) {}

  private prepare(sql: string, params?: readonly Primitive[]): D1PreparedStatement {
    const values = bindable(params);
    const stmt = this.d1.prepare(sql);
    return values.length > 0 ? stmt.bind(...values) : stmt;
  }

  select<T extends Row = Row>(sql: string, params?: readonly Primitive[]): Promise<T[]> {
    return guarded(async () => {
      const result = await this.prepare(sql, params).all<T>();
      return result.results ?? [];
    });
  }

  first<T extends Row = Row>(sql: string, params?: readonly Primitive[]): Promise<T | null> {
    return guarded(async () => (await this.prepare(sql, params).first<T>()) ?? null);
  }

  execute(sql: string, params?: readonly Primitive[]): Promise<{ changes: number; lastRowId: number | null }> {
    return guarded(async () => {
      const result = await this.prepare(sql, params).run();
      const meta = result.meta as { changes?: number; last_row_id?: number } | undefined;
      return { changes: meta?.changes ?? 0, lastRowId: typeof meta?.last_row_id === 'number' ? meta.last_row_id : null };
    });
  }

  batch(statements: readonly { sql: string; params?: readonly Primitive[] }[]): Promise<void> {
    return guarded(async () => {
      if (statements.length === 0) return;
      await this.d1.batch(statements.map((s) => this.prepare(s.sql, s.params)));
    });
  }

  table<T extends Row = Row>(name: string): QueryBuilder<T> {
    return new Builder<T>(this, name);
  }
}

/** The thin layer over a D1 binding (`env.DB`). Every value travels as a bound parameter. */
export function createDatabase(d1: D1Database): Database {
  return new D1DatabaseAdapter(d1);
}

/**
 * The D1 database the environment holds under `binding`, or null when that binding is not a D1
 * (absent, or anything else: an R2 bucket never comes out of here). The app reads its database
 * binding through this, never as `env[name]` (0.2.9: `sb verify --strict` refuses an environment
 * read it cannot name, as it could be the bucket).
 */
export function d1From(env: Readonly<Record<string, unknown>>, binding: string): D1Database | null {
  const value = Object.prototype.hasOwnProperty.call(env, binding) ? env[binding] : undefined;
  return typeof value === 'object' && value !== null && typeof (value as { prepare?: unknown }).prepare === 'function' && typeof (value as { put?: unknown }).put !== 'function' ? (value as D1Database) : null;
}
