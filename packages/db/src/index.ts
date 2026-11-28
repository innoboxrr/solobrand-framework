export type * from './contracts.js';
import { notImplemented, token } from '@solobrand/core';
import type { Database, DbTokens, Migration, Migrator } from './contracts.js';

export const dbTokens: DbTokens = {
  database: token<Database>('db.database'),
  migrator: token<Migrator>('db.migrator'),
};

export { createDatabase, bindable, mapDriverError } from './database/database.js';
export { dbMessages } from './database/messages.js';
export { Builder, encodeValue, DEFAULT_PER_PAGE, MAX_PER_PAGE, type BuilderOptions, type TrashedMode } from './query/builder.js';
export { quoteIdentifier, isIdentifier } from './query/identifiers.js';
export { encodeCast, decodeCast, encodeRow, decodeRow } from './model/casts.js';
export {
  Model,
  configureModels,
  resetModelConfig,
  CREATED_AT,
  UPDATED_AT,
  DELETED_AT,
  type ModelConfig,
  type ModelClass,
  type AttributesOf,
} from './model/model.js';

/** Implemented by F2 (P24-57). */
export function createMigrator(_db: Database, _migrations: readonly Migration[]): Migrator {
  return notImplemented('F2 db');
}
