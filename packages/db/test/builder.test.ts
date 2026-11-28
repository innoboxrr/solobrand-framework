import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { Builder, createDatabase, quoteIdentifier, type Database, type Operator } from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT, age INTEGER, role TEXT);
CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, title TEXT, deleted_at TEXT);
`;

function setup(): { db: Database; log: string[] } {
  const fake = createFakeD1(SCHEMA);
  return { db: createDatabase(fake.d1), log: fake.log };
}

async function seed(db: Database): Promise<void> {
  const users = [
    { name: 'Ana', email: 'ana@x.test', age: 30, role: 'admin' },
    { name: 'Beto', email: 'beto@x.test', age: 22, role: 'user' },
    { name: 'Caro', email: 'caro@x.test', age: 41, role: 'user' },
    { name: 'Dani', email: null, age: 17, role: 'guest' },
  ];
  for (const u of users) await db.table('users').insert(u);
}

describe('QueryBuilder · SQL', () => {
  it('compiles a parameterized select with quoted identifiers', () => {
    const { db } = setup();
    const q = db.table('users').select('id', 'name').where('age', '>=', 18).where('role', 'user').orderBy('name', 'desc').limit(10).offset(5);
    expect(q.toSql()).toEqual({
      sql: 'SELECT "id", "name" FROM "users" WHERE "age" >= ? AND "role" = ? ORDER BY "name" DESC LIMIT ? OFFSET ?',
      params: [18, 'user', 10, 5],
    });
  });

  it('where(column, null) is IS NULL; != null is IS NOT NULL', () => {
    const { db } = setup();
    expect(db.table('users').where('email', null).toSql().sql).toContain('"email" IS NULL');
    expect(db.table('users').where('email', '!=', null).toSql().sql).toContain('"email" IS NOT NULL');
    expect(db.table('users').whereNull('email').whereNotNull('name').toSql().sql).toBe(
      'SELECT * FROM "users" WHERE "email" IS NULL AND "name" IS NOT NULL',
    );
  });

  it('in / not in take arrays, one placeholder per value', () => {
    const { db } = setup();
    expect(db.table('users').where('id', 'in', [1, 2, 3]).toSql()).toEqual({ sql: 'SELECT * FROM "users" WHERE "id" IN (?, ?, ?)', params: [1, 2, 3] });
    expect(db.table('users').where('id', 'not in', [4]).toSql().sql).toContain('"id" NOT IN (?)');
  });

  it('an empty in matches nothing; an empty not in matches everything', async () => {
    const { db } = setup();
    await seed(db);
    expect(await db.table('users').where('id', 'in', []).get()).toEqual([]);
    expect(await db.table('users').where('id', 'not in', []).count()).toBe(4);
  });

  it('in without an array, or an array with another operator, is refused', () => {
    const { db } = setup();
    expect(() => db.table('users').where('id', 'in', 1)).toThrow(AppError);
    expect(() => db.table('users').where('id', '=', [1, 2])).toThrow(AppError);
  });

  it('offset without limit uses LIMIT -1 (SQLite needs a LIMIT)', () => {
    const { db } = setup();
    expect(db.table('users').offset(2).toSql()).toEqual({ sql: 'SELECT * FROM "users" LIMIT ? OFFSET ?', params: [-1, 2] });
  });

  it('limit/offset must be non-negative integers', () => {
    const { db } = setup();
    expect(() => db.table('users').limit(-1)).toThrow(AppError);
    expect(() => db.table('users').limit(1.5)).toThrow(AppError);
    expect(() => db.table('users').offset(Number.NaN)).toThrow(AppError);
  });

  it('qualified table.column identifiers are quoted part by part', () => {
    expect(quoteIdentifier('users.id')).toBe('"users"."id"');
  });
});

describe('QueryBuilder · security: identifiers can never carry SQL', () => {
  const evil = [
    'id; DROP TABLE users',
    'id" OR 1=1 --',
    'name)',
    '1id',
    '',
    'a b',
    'users.id.x',
    '"id"',
    "id'",
    'id--',
    'id/*',
    'ñame',
  ];

  it.each(evil)('rejects %j as a column in every position', (bad) => {
    const { db } = setup();
    const q = () => db.table('users');
    expect(() => q().where(bad, 1)).toThrow(AppError);
    expect(() => q().where(bad, '=', 1)).toThrow(AppError);
    expect(() => q().orWhere(bad, '=', 1)).toThrow(AppError);
    expect(() => q().whereNull(bad)).toThrow(AppError);
    expect(() => q().whereNotNull(bad)).toThrow(AppError);
    expect(() => q().orderBy(bad)).toThrow(AppError);
    expect(() => q().select(bad)).toThrow(AppError);
    expect(() => db.table(bad)).toThrow(AppError);
  });

  it('rejects an injected column name in insert/update values', async () => {
    const { db, log } = setup();
    await expect(db.table('users').insert({ 'name) VALUES (1); DROP TABLE users; --': 'x' })).rejects.toThrow(AppError);
    await expect(db.table('users').update({ 'name = 1; --': 'x' })).rejects.toThrow(AppError);
    expect(log).toEqual([]);
  });

  it('rejects an unknown operator (a JS caller can pass anything)', () => {
    const { db } = setup();
    expect(() => db.table('users').where('id', '= 1 OR 1 =' as Operator, 1)).toThrow(AppError);
    expect(() => db.table('users').orWhere('id', 'between' as Operator, 1)).toThrow(AppError);
  });

  it('rejects an invalid order direction', () => {
    const { db } = setup();
    expect(() => db.table('users').orderBy('id', 'desc; DROP TABLE users' as 'desc')).toThrow(AppError);
  });

  it('values are always bound: a hostile string is stored and matched literally', async () => {
    const { db } = setup();
    await seed(db);
    const bobby = "Robert'); DROP TABLE users; --";
    await db.table('users').insert({ name: bobby });
    expect(await db.table('users').where('name', bobby).count()).toBe(1);
    expect(await db.table('users').where('name', "' OR '1'='1").count()).toBe(0);
    expect(await db.table('users').count()).toBe(5);
    const { sql } = db.table('users').where('name', bobby).toSql();
    expect(sql).not.toContain('Robert');
  });

  it('refuses objects as values', () => {
    const { db } = setup();
    expect(() => db.table('users').where('id', { toString: () => '1 OR 1=1' } as unknown as string)).toThrow(AppError);
  });
});

describe('QueryBuilder · running', () => {
  it('get / first / firstOrFail / count', async () => {
    const { db } = setup();
    await seed(db);
    expect((await db.table('users').where('role', 'user').orderBy('age').get()).map((u) => u['name'])).toEqual(['Beto', 'Caro']);
    expect(await db.table('users').select('name').where('age', '<', 18).first()).toEqual({ name: 'Dani' });
    expect(await db.table('users').where('age', '>', 100).first()).toBeNull();
    await expect(db.table('users').where('age', '>', 100).firstOrFail()).rejects.toMatchObject({ code: 'not_found', status: 404 });
    expect(await db.table('users').where('role', 'user').count()).toBe(2);
    expect(await db.table('users').where('name', 'like', '%a%').count()).toBe(3);
  });

  it('first() does not change the builder for later calls', async () => {
    const { db } = setup();
    await seed(db);
    const q = db.table('users');
    await q.first();
    expect(await q.get()).toHaveLength(4);
  });

  it('orWhere joins with OR', async () => {
    const { db } = setup();
    await seed(db);
    const q = db.table('users').where('role', 'admin').orWhere('age', '<', 18);
    expect(q.toSql().sql).toBe('SELECT * FROM "users" WHERE ("role" = ? OR "age" < ?)');
    expect(await q.count()).toBe(2);
  });

  it('count respects limit/offset', async () => {
    const { db } = setup();
    await seed(db);
    expect(await db.table('users').limit(2).count()).toBe(2);
  });

  it('paginate returns data and meta with total', async () => {
    const { db } = setup();
    await seed(db);
    const page = await db.table('users').orderBy('id').paginate(2, 3);
    expect(page.meta).toEqual({ page: 2, perPage: 3, total: 4, lastPage: 2 });
    expect(page.data.map((u) => u['name'])).toEqual(['Dani']);
    const empty = await db.table('users').where('age', '>', 99).paginate(1);
    expect(empty.meta).toEqual({ page: 1, perPage: 15, total: 0, lastPage: 1 });
  });

  it('paginate normalises bad page/perPage input', async () => {
    const { db } = setup();
    await seed(db);
    expect((await db.table('users').paginate(-3, 2)).meta.page).toBe(1);
    expect((await db.table('users').paginate(Number.NaN)).meta.page).toBe(1);
    expect((await db.table('users').paginate(1, 10_000)).meta.perPage).toBe(100);
    expect((await db.table('users').paginate(1, 0)).meta.perPage).toBe(1);
  });

  it('insert returns the new id; update and delete return changes', async () => {
    const { db } = setup();
    await seed(db);
    expect(await db.table('users').insert({ name: 'Eva', age: 50 })).toBe(5);
    expect(await db.table('users').where('role', 'user').update({ role: 'member' })).toBe(2);
    expect(await db.table('users').where('role', 'member').count()).toBe(2);
    expect(await db.table('users').update({})).toBe(0);
    expect(await db.table('users').where('age', '<', 18).delete()).toBe(1);
    expect(await db.table('users').count()).toBe(4);
  });

  it('insert with no values uses DEFAULT VALUES', async () => {
    const { db } = setup();
    expect(await db.table('users').insert({})).toBe(1);
  });

  it('update/delete with a limit only touch those rows', async () => {
    const { db } = setup();
    await seed(db);
    expect(await db.table('users').orderBy('age', 'desc').limit(1).update({ role: 'oldest' })).toBe(1);
    expect(await db.table('users').where('role', 'oldest').first()).toMatchObject({ name: 'Caro' });
    expect(await db.table('users').orderBy('id').limit(2).delete()).toBe(2);
    expect(await db.table('users').count()).toBe(2);
  });

  it('a plain builder has no soft-delete scope', async () => {
    const { db } = setup();
    await db.table('posts').insert({ title: 'gone', deleted_at: '2026-01-01T00:00:00.000Z' });
    expect(await db.table('posts').count()).toBe(1);
  });
});

describe('QueryBuilder · soft deletes', () => {
  function posts(db: Database): Builder {
    return new Builder(db, 'posts', { softDeleteColumn: 'deleted_at', now: () => new Date('2026-11-28T12:00:00Z') });
  }

  it('hides trashed rows; withTrashed / onlyTrashed lift the scope', async () => {
    const { db } = setup();
    await posts(db).insert({ user_id: 1, title: 'a' });
    await posts(db).insert({ user_id: 1, title: 'b' });
    await posts(db).where('title', 'b').delete();
    expect(await db.table('posts').where('title', 'b').first()).toMatchObject({ deleted_at: '2026-11-28T12:00:00.000Z' });
    expect(await posts(db).count()).toBe(1);
    expect(await posts(db).withTrashed().count()).toBe(2);
    expect((await posts(db).onlyTrashed().get()).map((p) => p['title'])).toEqual(['b']);
    expect(await posts(db).where('title', 'b').restore()).toBe(1);
    expect(await posts(db).count()).toBe(2);
    expect(await posts(db).where('title', 'a').forceDelete()).toBe(1);
    expect(await posts(db).withTrashed().count()).toBe(1);
  });

  it('an orWhere cannot escape the scope (conditions are parenthesised)', async () => {
    const { db } = setup();
    await posts(db).insert({ user_id: 1, title: 'live' });
    await posts(db).insert({ user_id: 2, title: 'trashed' });
    await posts(db).where('title', 'trashed').delete();
    const q = posts(db).where('user_id', 1).orWhere('user_id', '=', 2);
    expect(q.toSql().sql).toBe('SELECT * FROM "posts" WHERE ("user_id" = ? OR "user_id" = ?) AND "deleted_at" IS NULL');
    expect((await q.get()).map((p) => p['title'])).toEqual(['live']);
  });
});
