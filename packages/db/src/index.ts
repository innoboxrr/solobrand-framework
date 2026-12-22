export type * from './contracts.js';
import { token } from '@solobrand/core';
import type { Database, DbTokens, Migrator } from './contracts.js';

export const dbTokens: DbTokens = {
  database: token<Database>('db.database'),
  migrator: token<Migrator>('db.migrator'),
};

export { createDatabase, bindable, mapDriverError, d1From } from './database/database.js';
export { dbMessages } from './database/messages.js';
export {
  Builder,
  encodeValue,
  escapeLike,
  maxPage,
  DEFAULT_PER_PAGE,
  MAX_PER_PAGE,
  type BuilderOptions,
  type EagerLoader,
  type TrashedMode,
} from './query/builder.js';
export { quoteIdentifier, isIdentifier } from './query/identifiers.js';
export { encodeCast, decodeCast, encodeRow, decodeRow, CASTS } from './model/casts.js';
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
export {
  belongsTo,
  hasMany,
  belongsToMany,
  BelongsToManyBuilder,
  IN_CHUNK,
  type RelationDef,
  type RelatedModel,
  type BelongsToOptions,
  type HasManyOptions,
  type BelongsToManyOptions,
} from './model/relations.js';

// Schema + migrations sub-front. Named exports, not `export *`: the schema's
// identifier quoter would clash with the query builder's `quoteIdentifier`
// (that one also accepts `table.column`; DDL only takes plain names).
export {
  createSchema,
  SchemaState,
  REBUILD_PREFIX,
  guessTable,
  indexName,
  sqlLiteral,
  schemaMessages,
  type ColumnKind,
  type ColumnSpec,
  type IndexSpec,
  type OnDelete,
  type TableState,
} from './schema/index.js';
export {
  createMigrator,
  LEDGER_TABLE,
  migrationName,
  sortMigrations,
  MIGRATION_NAME,
  migrationMessages,
  type MigratorOptions,
} from './migrations/index.js';
