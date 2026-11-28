export type * from './contracts.js';
import { notImplemented, token } from '@solobrand/core';
import type { Cast, Database, DbTokens, Migration, Migrator, QueryBuilder, Row } from './contracts.js';

export const dbTokens: DbTokens = {
  database: token<Database>('db.database'),
  migrator: token<Migrator>('db.migrator'),
};

/** Implemented by F2 (P24-57). */
export function createDatabase(_d1: D1Database): Database {
  return notImplemented('F2 db');
}

/** Implemented by F2 (P24-57). */
export function createMigrator(_db: Database, _migrations: readonly Migration[]): Migrator {
  return notImplemented('F2 db');
}

/** Base model. F2 implements the statics' behaviour; the metadata shape is frozen. */
export abstract class Model<A extends Row = Row> {
  static table = '';
  static primaryKey = 'id';
  static fillable: readonly string[] = [];
  static hidden: readonly string[] = [];
  static casts: Readonly<Record<string, Cast>> = {};
  static timestamps = true;
  static softDeletes = false;

  constructor(readonly attributes: A) {}

  static query<T extends Row>(this: { table: string }, _db: Database): QueryBuilder<T> {
    return notImplemented('F2 db');
  }

  toJSON(): Record<string, unknown> {
    return notImplemented('F2 db');
  }
}
