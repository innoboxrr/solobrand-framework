/** T-IN-1, T-IN-2, T-IN-7, T-IN-8 — SQL from rules, ReDoS in formats, unique/exists semantics. */
import { describe, expect, it } from 'vitest';
import { createValidator, exists, quoteIdentifier, unique } from '../targets.js';
import { lookupOver, sqliteDb } from '../helpers/sqlite.js';

const v = createValidator();

describe('SQL injection via identifiers in unique/exists (T-IN-2)', () => {
  const hostile = [
    'users; DROP TABLE users',
    'users"--',
    'users WHERE 1=1 --',
    'email) OR 1=1 --',
    'main.users',
    '"users"',
    'users\u0000',
    'üsers',
    '',
    'a'.repeat(65),
    '1users',
  ];

  it.each(hostile)('quoteIdentifier refuses %j', (name) => {
    expect(() => quoteIdentifier('unique', name)).toThrow();
  });

  it.each(hostile)('unique()/exists() refuse a hostile table %j at definition time', (name) => {
    expect(() => unique(name, 'email')).toThrow();
    expect(() => exists('users', name)).toThrow();
  });

  it('the pipe-string form refuses identifiers too (unique:users;DROP,email)', async () => {
    await expect(v.validate({ email: 'a@b.co' }, { email: 'unique:users;DROP TABLE users,email' })).rejects.toThrow();
  });

  it('the value is always a bound parameter, never interpolated', async () => {
    const seen: { sql: string; params: readonly unknown[] }[] = [];
    const payload = "x' OR '1'='1";
    await v.validate({ email: payload }, { email: [unique('users', 'email')] }, {
      lookup: async (sql, params) => {
        seen.push({ sql, params });
        return 0;
      },
    });
    expect(seen[0]?.sql).not.toContain(payload);
    expect(seen[0]?.params).toEqual([payload]);
  });

  it('`ignore` from the pipe string is bound, not interpolated (unique:users,email,<id from URL>)', async () => {
    const seen: string[] = [];
    await v.validate({ email: 'a@b.co' }, { email: 'unique:users,email,1 OR 1=1' }, {
      lookup: async (sql) => {
        seen.push(sql);
        return 0;
      },
    });
    expect(seen[0]).not.toMatch(/OR 1=1/);
  });
});

describe('exists semantics over real SQLite (T-IN-8)', () => {
  const db = sqliteDb([
    'CREATE TABLE users (id INTEGER PRIMARY KEY)',
    'CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL)',
    'INSERT INTO users (id) VALUES (1), (2)',
    'INSERT INTO posts (id, user_id) VALUES (10, 1), (11, 1)',
  ]);
  const lookup = lookupOver(db);

  it('a missing id in a list fails on a unique column', async () => {
    const res = await v.validate({ ids: [1, 999] }, { ids: ['required', 'array', exists('users', 'id')] }, { lookup });
    expect(res.ok).toBe(false);
  });

  // SEC-001: COUNT(*) counts duplicate rows, so on a non-unique column a missing value is
  // "covered" by a duplicate of another one.
  it.fails('SEC-001: a missing value in a list fails on a NON-unique column too', async () => {
    const res = await v.validate({ owners: [1, 999] }, { owners: ['required', 'array', exists('posts', 'user_id')] }, { lookup });
    expect(res.ok).toBe(false);
  });
});

describe('ReDoS (T-IN-7)', () => {
  const evil = [
    ['email', `${'a'.repeat(64)}@${'a.'.repeat(90)}!`],
    ['email', `${'a'.repeat(5000)}@`],
    ['url', `http://${'a'.repeat(5000)}`],
    ['datetime', `2026-01-01T00:00:00.${'9'.repeat(5000)}`],
    ['numeric', `${'1'.repeat(5000)}x`],
    ['integer', `${'1'.repeat(5000)}`],
    ['alpha_dash', `${'a'.repeat(100_000)}!`],
    ['uuid', `${'a'.repeat(100_000)}`],
  ] as const;

  it.each(evil)('%s on a hostile %#th input finishes in < 50 ms', async (rule, input) => {
    const t0 = performance.now();
    await v.validate({ f: input }, { f: `required|${rule}` });
    expect(performance.now() - t0).toBeLessThan(50);
  });
});
