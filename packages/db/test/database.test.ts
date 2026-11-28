import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { createDatabase, dbMessages } from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `CREATE TABLE items (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);`;

describe('createDatabase', () => {
  it('select, first, execute over D1', async () => {
    const { d1 } = createFakeD1(SCHEMA);
    const db = createDatabase(d1);
    const res = await db.execute('INSERT INTO items (name) VALUES (?)', ['a']);
    expect(res).toEqual({ changes: 1, lastRowId: 1 });
    await db.execute('INSERT INTO items (name) VALUES (?)', ['b']);
    expect(await db.select('SELECT name FROM items ORDER BY id')).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(await db.first('SELECT name FROM items WHERE id = ?', [2])).toEqual({ name: 'b' });
    expect(await db.first('SELECT name FROM items WHERE id = ?', [99])).toBeNull();
  });

  it('binds booleans as 1/0 (D1 has no boolean type)', async () => {
    const { d1 } = createFakeD1(SCHEMA);
    const db = createDatabase(d1);
    await db.execute('INSERT INTO items (name, active) VALUES (?, ?)', ['x', false]);
    expect(await db.first('SELECT active FROM items')).toEqual({ active: 0 });
  });

  it('refuses non-primitive and non-finite params', async () => {
    const db = createDatabase(createFakeD1(SCHEMA).d1);
    await expect(db.select('SELECT 1 WHERE 1 = ?', [{} as unknown as string])).rejects.toThrow(AppError);
    await expect(db.select('SELECT 1 WHERE 1 = ?', [Number.NaN])).rejects.toThrow(AppError);
  });

  it('batch is all or nothing', async () => {
    const { d1 } = createFakeD1(SCHEMA);
    const db = createDatabase(d1);
    await db.batch([
      { sql: 'INSERT INTO items (name) VALUES (?)', params: ['one'] },
      { sql: 'INSERT INTO items (name) VALUES (?)', params: ['two'] },
    ]);
    await expect(
      db.batch([
        { sql: 'INSERT INTO items (name) VALUES (?)', params: ['three'] },
        { sql: 'INSERT INTO items (name) VALUES (?)', params: ['one'] }, // unique violation
      ]),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect(await db.select('SELECT name FROM items ORDER BY id')).toEqual([{ name: 'one' }, { name: 'two' }]);
    await db.batch([]);
  });

  it('a unique violation becomes AppError(conflict) without leaking the driver message', async () => {
    const db = createDatabase(createFakeD1(SCHEMA).d1);
    await db.execute('INSERT INTO items (name) VALUES (?)', ['dup']);
    const error = await db.execute('INSERT INTO items (name) VALUES (?)', ['dup']).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'conflict', status: 409, messageKey: 'db.errors.unique_violation' });
    expect((error as AppError).message).not.toContain('items');
  });

  it('other driver errors pass through', async () => {
    const db = createDatabase(createFakeD1(SCHEMA).d1);
    await expect(db.select('SELECT * FROM nope')).rejects.toThrow(/no such table/);
  });

  it('table() returns a query builder', async () => {
    const db = createDatabase(createFakeD1(SCHEMA).d1);
    await db.table('items').insert({ name: 'z' });
    expect(await db.table('items').count()).toBe(1);
  });

  it('every message key has es and en', () => {
    expect(Object.keys(dbMessages.es).sort()).toEqual(Object.keys(dbMessages.en).sort());
  });
});
