import { describe, expect, it } from 'vitest';
import {
  D1RateLimitStore,
  D1SlidingRateLimitStore,
  RATE_LIMIT_TABLE,
  SLIDING_RATE_LIMIT_TABLE,
  rateLimitMigration,
  slidingRateLimitMigration,
  type D1Like,
  type D1StatementLike,
  type FrameworkMigration,
} from './index.js';

const MIGRATION_NAME = /^\d{4}_\d{2}_\d{2}_\d{6}_[a-z0-9]+(?:_[a-z0-9]+)*$/;

async function sqlite() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const statement = (sql: string, values: unknown[] = []): D1StatementLike => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...(values as never[])) ?? null) as T | null,
    run: async () => db.prepare(sql).run(...(values as never[])),
  });
  const d1: D1Like = { prepare: (sql: string) => statement(sql) };
  const run = (m: FrameworkMigration, dir: 'up' | 'down'): void => {
    const sql: string[] = [];
    m[dir]({ raw: (s) => sql.push(s) });
    for (const s of sql) db.exec(s);
  };
  const has = (table: string): boolean =>
    db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== undefined;
  return { d1, run, has };
}

describe('rate-limit migrations', () => {
  it('have migration names the migrator accepts', () => {
    expect(rateLimitMigration.name).toMatch(MIGRATION_NAME);
    expect(slidingRateLimitMigration.name).toMatch(MIGRATION_NAME);
  });

  it('create the table the D1 store upserts into, without ensureTable()', async () => {
    const { d1, run, has } = await sqlite();
    run(rateLimitMigration, 'up');
    expect(has(RATE_LIMIT_TABLE)).toBe(true);
    const store = new D1RateLimitStore(d1);
    expect((await store.hit('k', 60, 60_000)).count).toBe(1);
    expect((await store.hit('k', 60, 60_000)).count).toBe(2); // ON CONFLICT(key) needs the key to be unique
    run(rateLimitMigration, 'down');
    expect(has(RATE_LIMIT_TABLE)).toBe(false);
  });

  it('are idempotent over a table ensureTable() already created', async () => {
    const { d1, run, has } = await sqlite();
    await new D1RateLimitStore(d1).ensureTable();
    await new D1SlidingRateLimitStore(d1).ensureTable();
    run(rateLimitMigration, 'up');
    run(slidingRateLimitMigration, 'up');
    expect(has(RATE_LIMIT_TABLE) && has(SLIDING_RATE_LIMIT_TABLE)).toBe(true);
  });

  it('the sliding one serves D1SlidingRateLimitStore', async () => {
    const { d1, run, has } = await sqlite();
    run(slidingRateLimitMigration, 'up');
    expect((await new D1SlidingRateLimitStore(d1).hit('k', 60, 60_000)).count).toBe(1);
    run(slidingRateLimitMigration, 'down');
    expect(has(SLIDING_RATE_LIMIT_TABLE)).toBe(false);
  });
});
