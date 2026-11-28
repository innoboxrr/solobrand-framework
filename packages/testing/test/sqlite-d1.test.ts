import { describe, expect, it } from 'vitest';
import { createSqliteD1 } from '../src/sqlite-d1.js';

async function seeded() {
  const d1 = createSqliteD1();
  await d1.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1);\nCREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id));');
  return d1;
}

describe('SqliteD1Database (D1Database over better-sqlite3)', () => {
  it('runs, binds and reads like D1', async () => {
    const d1 = await seeded();
    const run = await d1.prepare('INSERT INTO users (email, active) VALUES (?, ?)').bind('a@x.test', false).run();
    expect(run.success).toBe(true);
    expect(run.meta.changes).toBe(1);
    expect(run.meta.last_row_id).toBe(1);
    expect(await d1.prepare('SELECT * FROM users WHERE id = ?').bind(1).first()).toEqual({ id: 1, email: 'a@x.test', active: 0 });
    expect(await d1.prepare('SELECT email FROM users').first('email')).toBe('a@x.test');
    expect(await d1.prepare('SELECT * FROM users WHERE id = 99').first()).toBeNull();
    expect((await d1.prepare('SELECT id FROM users').all()).results).toEqual([{ id: 1 }]);
    expect(await d1.prepare('SELECT id, email FROM users').raw()).toEqual([[1, 'a@x.test']]);
    expect(await d1.prepare('SELECT id, email FROM users').raw({ columnNames: true })).toEqual([['id', 'email'], [1, 'a@x.test']]);
  });

  it('refuses undefined bindings (D1 does too) and prefixes errors with D1_ERROR', async () => {
    const d1 = await seeded();
    expect(() => d1.prepare('SELECT ?').bind(undefined)).toThrow(/D1_TYPE_ERROR/);
    await d1.prepare('INSERT INTO users (email) VALUES (?)').bind('a@x.test').run();
    await expect(d1.prepare('INSERT INTO users (email) VALUES (?)').bind('a@x.test').run()).rejects.toThrow(/D1_ERROR: UNIQUE constraint failed/);
    await expect(d1.prepare('SELECT nope FROM users').first('nope')).rejects.toThrow(/D1_ERROR/);
    await expect(d1.prepare('SELECT email FROM users').first('missing')).rejects.toThrow(/D1_COLUMN_NOTFOUND/);
  });

  it('enforces foreign keys like D1', async () => {
    const d1 = await seeded();
    await expect(d1.prepare('INSERT INTO posts (user_id) VALUES (?)').bind(42).run()).rejects.toThrow(/FOREIGN KEY/);
  });

  it('batch is all or nothing', async () => {
    const d1 = await seeded();
    const insert = d1.prepare('INSERT INTO users (email) VALUES (?)');
    await expect(d1.batch([insert.bind('one@x.test'), insert.bind('one@x.test')])).rejects.toThrow(/UNIQUE/);
    expect(await d1.prepare('SELECT COUNT(*) AS n FROM users').first('n')).toBe(0);
    const results = await d1.batch([insert.bind('one@x.test'), d1.prepare('SELECT email FROM users')]);
    expect(results[1]?.results).toEqual([{ email: 'one@x.test' }]);
  });

  it('exec counts statements; sessions share the db; each instance is a fresh database', async () => {
    const d1 = await seeded();
    expect((await d1.exec('INSERT INTO users (email) VALUES (\'s@x.test\'); SELECT 1;')).count).toBe(2);
    const session = d1.withSession('first-primary');
    expect(await session.prepare('SELECT email FROM users').first('email')).toBe('s@x.test');
    expect(session.getBookmark()).toBeNull();
    const other = createSqliteD1();
    await expect(other.prepare('SELECT * FROM users').all()).rejects.toThrow(/no such table/);
  });

  it('binds byte arrays as blobs', async () => {
    const d1 = createSqliteD1();
    await d1.exec('CREATE TABLE b (data BLOB)');
    await d1.prepare('INSERT INTO b (data) VALUES (?)').bind(new Uint8Array([1, 2, 3])).run();
    const row = await d1.prepare('SELECT length(data) AS n FROM b').first<{ n: number }>();
    expect(row?.n).toBe(3);
  });
});
