import { describe, expect, it } from 'vitest';
import type { Database, Primitive } from '@solobrand/db';
import { createMany, defineFactory, makeMany } from '../src/index.js';
import { createSqliteD1 } from '../src/sqlite-d1.js';
import { fakeDatabase } from './fakes.js';

async function db(): Promise<Database> {
  const d1 = createSqliteD1();
  await d1.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, active INTEGER, meta TEXT)');
  return fakeDatabase(d1);
}

describe('defineFactory', () => {
  it('make() uses a sequence starting at 1 that never repeats; overrides win', () => {
    const users = defineFactory('users', (n) => ({ email: `u${n}@x.test`, name: `U${n}` }));
    expect(users.make()).toEqual({ email: 'u1@x.test', name: 'U1' });
    expect(users.make({ name: 'Ana' })).toEqual({ email: 'u2@x.test', name: 'Ana' });
    expect(users.count(3).make().email).toBe('u5@x.test');
    expect(users.make().email).toBe('u6@x.test');
  });

  it('create() inserts with bound values and returns the id', async () => {
    const d = await db();
    const users = defineFactory('users', (n) => ({ email: `u${n}@x.test`, name: "O'Brien; DROP TABLE users" as string | null, active: true, meta: { a: 1 } as unknown }));
    const one = await users.create(d, { name: null });
    expect(one.id).toBe(1);
    expect(await d.first('SELECT * FROM users WHERE id = ?', [one.id])).toEqual({ id: 1, email: 'u1@x.test', name: null, active: 1, meta: '{"a":1}' });
    const two = await users.create(d);
    expect((await d.first<{ name: Primitive }>('SELECT name FROM users WHERE id = ?', [two.id]))?.name).toBe("O'Brien; DROP TABLE users");
  });

  it('count(n): create() inserts n rows; createMany/makeMany return them all', async () => {
    const d = await db();
    const users = defineFactory('users', (n) => ({ email: `u${n}@x.test` }));
    const last = await users.count(2).create(d);
    expect(last.id).toBe(2);
    const many = await createMany(users.count(3), d, { name: 'same' } as Partial<{ email: string }>);
    expect(many.map((u) => u.id)).toEqual([3, 4, 5]);
    expect(makeMany(users.count(2)).map((u) => u.email)).toEqual(['u6@x.test', 'u7@x.test']);
    expect(makeMany(users)).toHaveLength(1);
    const pair = await users.count(2).createMany(d);
    expect(pair).toHaveLength(2);
    expect(pair[1]!.id).toBe(pair[0]!.id + 1);
    expect(pair[0]!.email).not.toBe(pair[1]!.email);
    expect(users.count(2).makeMany({ email: 'same' }).map((u) => u.email)).toEqual(['same', 'same']);
    expect((await d.first<{ n: number }>('SELECT COUNT(*) AS n FROM users'))?.n).toBe(7);
  });

  it('refuses bad identifiers and bad counts', async () => {
    expect(() => defineFactory('users; --', () => ({}))).toThrow(/invalid SQL identifier/);
    const evil = defineFactory('users', () => ({ ['email") VALUES (1); --']: 'x' }));
    await expect(evil.create(await db())).rejects.toThrow(/invalid SQL identifier/);
    expect(() => defineFactory('users', () => ({})).count(0)).toThrow(/count/);
  });
});
