/**
 * The rate-limit stores' tables as framework migrations: list them in the app's migrations
 * (next to the auth ones) so the tables ship with the deploy and are recorded in the
 * migration ledger, instead of being created at run time by `ensureTable()`.
 *
 *   import { rateLimitMigration } from '@solobrand/http';
 *   export const migrations = [...authMigrations, rateLimitMigration, ...appMigrations];
 *
 * Shaped like `Migration` from @solobrand/db (this package does not depend on it). The DDL is
 * `CREATE TABLE IF NOT EXISTS`, the same statement `ensureTable()` runs, so an app whose
 * table already exists migrates without error.
 */
import { RATE_LIMIT_MIGRATION, RATE_LIMIT_TABLE } from './rate-limit.js';
import { SLIDING_RATE_LIMIT_MIGRATION, SLIDING_RATE_LIMIT_TABLE } from './sliding-window.js';

/** The part of @solobrand/db's `Schema` these migrations use. */
export interface RawSchemaLike {
  raw(sql: string): void;
}

/** Structurally a @solobrand/db `Migration`. */
export interface FrameworkMigration {
  readonly name: string;
  up(schema: RawSchemaLike): void;
  down(schema: RawSchemaLike): void;
}

/** Table of `D1RateLimitStore` (`rateLimit`). */
export const rateLimitMigration: FrameworkMigration = {
  name: '2026_11_28_000100_create_sb_rate_limits_table',
  up: (schema) => schema.raw(RATE_LIMIT_MIGRATION),
  down: (schema) => schema.raw(`DROP TABLE IF EXISTS ${RATE_LIMIT_TABLE}`),
};

/** Table of `D1SlidingRateLimitStore` (`slidingRateLimit`). */
export const slidingRateLimitMigration: FrameworkMigration = {
  name: '2026_11_28_000101_create_sb_rate_limits_sliding_table',
  up: (schema) => schema.raw(SLIDING_RATE_LIMIT_MIGRATION),
  down: (schema) => schema.raw(`DROP TABLE IF EXISTS ${SLIDING_RATE_LIMIT_TABLE}`),
};
