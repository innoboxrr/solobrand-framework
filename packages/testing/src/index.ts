/**
 * @solobrand/testing — public contracts (FROZEN by F0) + stubs. Implemented by F2 (P24-57).
 * Tests run on the real Workers runtime (@cloudflare/vitest-pool-workers), each with a fresh D1.
 */
import { createApplication, type Application } from '@solobrand/core';
import { createDatabase, createMigrator, dbTokens, type Database, type Migration, type Row } from '@solobrand/db';
import type { Kernel, Principal } from '@solobrand/http';
import { TestClient } from './client.js';
import { defineFactoryImpl } from './factory.js';
import { generateTestKey, TESTING_FLAG, TESTING_KEY } from './hook.js';

export interface TestApp {
  readonly app: Application;
  readonly db: Database;
  /** Sends a request through the kernel, keeping cookies between calls like a browser. */
  request(path: string, init?: RequestInit & { json?: unknown }): Promise<TestResponse>;
  /** Next requests authenticate as this user (session guard; `via: 'token'` for the token guard). */
  actingAs(user: { id: number; email: string }, options?: { via?: Principal['via']; scopes?: readonly string[] }): TestApp;
  /** A second, independent client (another browser): for "someone else gets 404" tests. */
  anotherClient(): TestApp;
}

export interface TestResponse {
  readonly status: number;
  readonly headers: Headers;
  json<T = unknown>(): Promise<T>;
  text(): Promise<string>;
}

export interface Factory<T extends Row> {
  make(overrides?: Partial<T>): T;
  create(db: Database, overrides?: Partial<T>): Promise<T & { id: number }>;
  count(n: number): Factory<T>;
  /** Every row of `count(n)` (1 by default), not inserted. */
  makeMany(overrides?: Partial<T>): T[];
  /** Inserts every row of `count(n)` and returns them all, in order, with their ids. */
  createMany(db: Database, overrides?: Partial<T>): Promise<(T & { id: number })[]>;
}

function isD1(value: unknown): value is D1Database {
  return typeof value === 'object' && value !== null && typeof (value as { prepare?: unknown }).prepare === 'function' && typeof (value as { batch?: unknown }).batch === 'function';
}

/**
 * A fresh app per call: a fresh D1 (in-memory SQLite in Node, or `env.DB` when
 * you pass one — e.g. the isolated D1 of @cloudflare/vitest-pool-workers), the
 * migrations applied, and `env.SOLOBRAND_TESTING = '1'` plus a random
 * `SOLOBRAND_TEST_KEY` so `actingAs()` works. Values in `options.env` win
 * (pass `SOLOBRAND_TESTING: '0'` to run as production would).
 * Return `{ kernel, app }` from `kernel` and `t.app` is the kernel's own app.
 */
export async function createTestApp(options: { kernel: (env: Record<string, unknown>) => Kernel | { kernel: Kernel; app: Application }; migrations: readonly Migration[]; env?: Record<string, unknown> }): Promise<TestApp> {
  const given = options.env ?? {};
  const d1: D1Database = isD1(given['DB']) ? given['DB'] : (await import('./sqlite-d1.js')).createSqliteD1();
  const env: Record<string, unknown> = { [TESTING_FLAG]: '1', [TESTING_KEY]: generateTestKey(), ...given, DB: d1 };
  const db = createDatabase(d1);
  await createMigrator(db, options.migrations).migrate();
  const built = options.kernel(env);
  const kernel = 'fetch' in built ? built : built.kernel;
  let app: Application | null = 'fetch' in built ? null : built.app;
  // Boot it now (idempotent) so `t.app.make(...)` works before the first request.
  if (app !== null) await app.boot();
  return new TestClient({
    kernel,
    env,
    db,
    // The kernel's own app when given; otherwise built on first use over the same env with this db bound.
    app: () => {
      if (app === null) {
        app = createApplication({ env });
        app.instance(dbTokens.database, db);
      }
      return app;
    },
  });
}

/** `(seq) => row`: seq starts at 1 and never repeats for this factory. */
export function defineFactory<T extends Row>(table: string, definition: (seq: number) => T): Factory<T> {
  return defineFactoryImpl(table, definition);
}

export { TestClient, CookieJar, BufferedResponse, BASE_URL, CSRF_HEADER } from './client.js';
export { makeMany, createMany } from './factory.js';
export {
  TestAssertionError,
  assertStatus,
  assertJsonPath,
  assertValidationError,
  assertNoValidationError,
  assertDatabaseHas,
  assertDatabaseMissing,
  assertDatabaseCount,
  jsonPath,
} from './assertions.js';
export {
  TEST_PRINCIPAL_HEADER,
  TEST_KEY_HEADER,
  TESTING_FLAG,
  TESTING_KEY,
  readTestPrincipal,
  testHookEnabled,
  testPrincipalMiddleware,
  encodeTestPrincipal,
  generateTestKey,
} from './hook.js';
