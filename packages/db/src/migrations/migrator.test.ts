import { AppError } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import type { Database, Migration } from '../contracts.js';
import { createMigrator, LEDGER_TABLE, migrationMessages, migrationName, MIGRATION_NAME, sortMigrations } from './index.js';
import { sqliteDatabase } from './sqlite-database.testkit.js';

const asDb = (d: ReturnType<typeof sqliteDatabase>): Database => d as unknown as Database;

const createUsers: Migration = {
  name: '2026_11_27_000001_create_users',
  up: (s) => s.create('users', (t) => { t.id(); t.string('email').unique(); t.timestamps(); }),
  down: (s) => s.drop('users'),
};
const createPosts: Migration = {
  name: '2026_11_27_000002_create_posts',
  up: (s) => s.create('posts', (t) => { t.id(); t.foreignId('user_id').constrained(); t.money('price_cents'); }),
  down: (s) => s.drop('posts'),
};
const dropPostUser: Migration = {
  name: '2026_11_28_000001_drop_posts_user',
  up: (s) => s.table('posts', (t) => t.dropColumn('user_id')), // FK column: needs the rebuild, needs replayed state
  down: (s) => s.table('posts', (t) => t.foreignId('user_id').constrained().nullable()),
};
const broken: Migration = {
  name: '2026_11_28_000002_broken',
  up: (s) => {
    s.create('half', (t) => t.id());
    s.table('ghost_table', (t) => t.text('x').nullable()); // fails at run time, after `half` was created
  },
  down: (s) => s.drop('half'),
};

const fixed = () => new Date('2026-11-28T10:00:00.000Z');

function errorOf(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('did not throw');
}

async function rejection(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('did not reject');
}

describe('Migrator', () => {
  it('migrate applies pending migrations in name order and records them in one batch number', async () => {
    const raw = sqliteDatabase();
    const m = createMigrator(asDb(raw), [createPosts, createUsers], { now: fixed });
    expect(await m.migrate()).toEqual([createUsers.name, createPosts.name]);
    expect(raw.tables()).toEqual([LEDGER_TABLE, 'posts', 'users']);
    expect(raw.raw.prepare(`SELECT name, batch, applied_at FROM ${LEDGER_TABLE} ORDER BY id`).all()).toEqual([
      { name: createUsers.name, batch: 1, applied_at: '2026-11-28T10:00:00.000Z' },
      { name: createPosts.name, batch: 1, applied_at: '2026-11-28T10:00:00.000Z' },
    ]);
    expect(await m.migrate()).toEqual([]);
  });

  it('each migration is ONE batch that includes its ledger row', async () => {
    const raw = sqliteDatabase();
    const calls: { sql: string }[][] = [];
    const db = asDb(raw);
    const spy: Database = { ...db, batch: async (st) => { calls.push([...st]); await db.batch(st); }, select: db.select, first: db.first, execute: db.execute, table: db.table };
    await createMigrator(spy, [createUsers, createPosts]).migrate();
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c.at(-1)?.sql).toMatch(/^INSERT INTO "_migrations"/);
    expect(calls[0]?.some((s) => s.sql.startsWith('CREATE TABLE "users"'))).toBe(true);
  });

  it('a failed migration leaves nothing half-applied and is not recorded; earlier ones stay', async () => {
    const raw = sqliteDatabase();
    const m = createMigrator(asDb(raw), [createUsers, broken]);
    const e = await rejection(m.migrate());
    expect(e.messageKey).toBe('db.migrations.failed');
    expect(e.params).toEqual({ name: broken.name });
    expect(String(e.cause)).toMatch(/no such table/);
    expect(raw.tables()).toEqual([LEDGER_TABLE, 'users']); // no `half`
    expect((await m.status()).map((s) => [s.name, s.applied])).toEqual([
      [createUsers.name, true],
      [broken.name, false],
    ]);
  });

  it('rollback undoes the last batch and restores the schema', async () => {
    const raw = sqliteDatabase();
    await createMigrator(asDb(raw), [createUsers]).migrate();
    const before = raw.raw.prepare(`SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name`).all();
    const m = createMigrator(asDb(raw), [createUsers, createPosts, dropPostUser]);
    expect(await m.migrate()).toEqual([createPosts.name, dropPostUser.name]);
    expect(raw.columns('posts')).toEqual(['id', 'price_cents']);
    expect(await m.rollback()).toEqual([dropPostUser.name, createPosts.name]);
    const after = raw.raw.prepare(`SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name`).all();
    expect(after).toEqual(before);
    expect((await m.status()).filter((s) => s.applied).map((s) => s.name)).toEqual([createUsers.name]);
  });

  it('rollback(steps) goes back by batches, and a re-migrate reapplies', async () => {
    const raw = sqliteDatabase();
    await createMigrator(asDb(raw), [createUsers]).migrate();
    await createMigrator(asDb(raw), [createUsers, createPosts]).migrate();
    const m = createMigrator(asDb(raw), [createUsers, createPosts, dropPostUser]);
    await m.migrate();
    expect(await m.rollback(2)).toEqual([dropPostUser.name, createPosts.name]);
    expect(raw.tables()).toEqual([LEDGER_TABLE, 'users']);
    expect(await m.rollback(5)).toEqual([createUsers.name]);
    expect(raw.tables()).toEqual([LEDGER_TABLE]);
    expect(await m.rollback()).toEqual([]);
    expect(await m.migrate()).toHaveLength(3);
    expect(raw.columns('posts')).toEqual(['id', 'price_cents']);
  });

  it('rollback of a dropped column brings it back (state replayed up to that migration)', async () => {
    const raw = sqliteDatabase();
    await createMigrator(asDb(raw), [createUsers, createPosts]).migrate();
    const m = createMigrator(asDb(raw), [createUsers, createPosts, dropPostUser]);
    await m.migrate();
    raw.raw.exec(`INSERT INTO posts (price_cents) VALUES (500)`);
    expect(await m.rollback()).toEqual([dropPostUser.name]);
    expect(raw.columns('posts')).toEqual(['id', 'price_cents', 'user_id']);
    expect(raw.raw.prepare('SELECT price_cents, user_id FROM posts').all()).toEqual([{ price_cents: 500, user_id: null }]);
    expect(() => raw.raw.exec('UPDATE posts SET user_id = 99')).toThrow(/FOREIGN KEY/);
  });

  it('refuses to roll back when an applied migration is gone from the code, touching nothing', async () => {
    const raw = sqliteDatabase();
    await createMigrator(asDb(raw), [createUsers, createPosts]).migrate();
    const e = await rejection(createMigrator(asDb(raw), [createUsers]).rollback());
    expect(e.messageKey).toBe('db.migrations.missing_for_rollback');
    expect(raw.tables()).toEqual([LEDGER_TABLE, 'posts', 'users']);
    expect((await rejection(createMigrator(asDb(raw), []).rollback(0))).messageKey).toBe('db.migrations.invalid_steps');
    expect((await rejection(createMigrator(asDb(raw), []).rollback(1.5))).messageKey).toBe('db.migrations.invalid_steps');
  });

  it('status lists every migration, applied with its time, and orphans from the ledger', async () => {
    const raw = sqliteDatabase();
    const m = createMigrator(asDb(raw), [createUsers, createPosts], { now: fixed });
    expect(await m.status()).toEqual([
      { name: createUsers.name, applied: false, appliedAt: null },
      { name: createPosts.name, applied: false, appliedAt: null },
    ]);
    expect(raw.tables()).toEqual([]); // status() is read-only: no ledger created
    await m.migrate();
    expect(await createMigrator(asDb(raw), [createPosts]).status()).toEqual([
      { name: createPosts.name, applied: true, appliedAt: '2026-11-28T10:00:00.000Z' },
      { name: createUsers.name, applied: true, appliedAt: '2026-11-28T10:00:00.000Z' },
    ]);
  });

  it('pending returns the SQL migrate() would run, without running anything', async () => {
    const raw = sqliteDatabase();
    await createMigrator(asDb(raw), [createUsers, createPosts]).migrate();
    raw.log.length = 0;
    const m = createMigrator(asDb(raw), [createUsers, createPosts, dropPostUser]);
    const plan = await m.pending();
    expect(plan.map((p) => p.name)).toEqual([dropPostUser.name]);
    expect(plan[0]?.sql[0]).toBe('PRAGMA defer_foreign_keys = ON');
    expect(raw.log.every((q) => /^SELECT/i.test(q))).toBe(true);
    expect(raw.columns('posts')).toEqual(['id', 'user_id', 'price_cents']);
    // What the rehearsal said is exactly what runs.
    const ran: string[] = [];
    const db = asDb(raw);
    await createMigrator({ ...db, select: db.select, first: db.first, execute: db.execute, table: db.table, batch: async (st) => { ran.push(...st.map((s) => s.sql)); await db.batch(st); } }, [createUsers, createPosts, dropPostUser]).migrate();
    expect(ran.slice(0, -1)).toEqual(plan[0]?.sql);
  });

  it('pending on a fresh database lists everything and creates no ledger', async () => {
    const raw = sqliteDatabase();
    const plan = await createMigrator(asDb(raw), [createUsers]).pending();
    expect(plan).toEqual([{ name: createUsers.name, sql: expect.arrayContaining([expect.stringMatching(/^CREATE TABLE "users"/)]) }]);
    expect(raw.tables()).toEqual([]);
  });

  it('refuses duplicate and malformed names when built', () => {
    expect(errorOf(() => createMigrator(asDb(sqliteDatabase()), [createUsers, { ...createPosts, name: createUsers.name }])).messageKey).toBe(
      'db.migrations.duplicate_name',
    );
    expect(errorOf(() => createMigrator(asDb(sqliteDatabase()), [{ ...createUsers, name: 'create_users' }])).messageKey).toBe('db.migrations.invalid_name');
  });
});

describe('migrationName and sortMigrations', () => {
  it('builds Laravel-style UTC names from a date and a slug', () => {
    expect(migrationName(new Date('2026-11-27T10:30:05Z'), 'Create reservas')).toBe('2026_11_27_103005_create_reservas');
    expect(migrationName(new Date('2026-01-02T00:00:00Z'), 'addTotalCents to Reservas')).toBe('2026_01_02_000000_add_total_cents_to_reservas');
    expect(migrationName(new Date('2026-01-02T00:00:00Z'), 'añadir campaña')).toBe('2026_01_02_000000_anadir_campana');
    expect(MIGRATION_NAME.test(migrationName(new Date(), 'x'))).toBe(true);
    expect(errorOf(() => migrationName(new Date(), '!!!')).messageKey).toBe('db.migrations.invalid_slug');
    expect(errorOf(() => migrationName(new Date('nope'), 'x')).messageKey).toBe('db.migrations.invalid_name');
  });

  it('sorts by name and refuses duplicates', () => {
    expect(sortMigrations([createPosts, dropPostUser, createUsers]).map((m) => m.name)).toEqual([createUsers.name, createPosts.name, dropPostUser.name]);
    expect(errorOf(() => sortMigrations([createUsers, createUsers])).messageKey).toBe('db.migrations.duplicate_name');
  });

  it('every message key exists in es and en', () => {
    expect(Object.keys(migrationMessages.es).sort()).toEqual(Object.keys(migrationMessages.en).sort());
  });
});

describe('Migrator with Schema.raw', () => {
  const rawCounters: Migration = {
    name: '2026_11_29_000001_create_counters',
    up: (s) => s.raw('CREATE TABLE IF NOT EXISTS "counters" ("key" TEXT PRIMARY KEY NOT NULL, "n" INTEGER NOT NULL)'),
    down: (s) => s.raw('DROP TABLE IF EXISTS "counters"'),
  };
  const exists = async (d: ReturnType<typeof sqliteDatabase>): Promise<boolean> =>
    (await d.first(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'counters'`)) !== null;

  it('applies and rolls back raw statements, even over a table that already exists', async () => {
    const d = sqliteDatabase();
    await d.batch([{ sql: 'CREATE TABLE "counters" ("key" TEXT PRIMARY KEY NOT NULL, "n" INTEGER NOT NULL)' }]);
    const m = createMigrator(asDb(d), [rawCounters], { now: fixed });
    expect(await m.migrate()).toEqual([rawCounters.name]);
    expect(await exists(d)).toBe(true);
    await m.rollback(1);
    expect(await exists(d)).toBe(false);
  });
});
