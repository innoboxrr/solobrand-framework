/** T-IN-2 — DDL has no bound parameters: names and DEFAULT literals are the only escape points. */
import { describe, expect, it } from 'vitest';
import { createSchema, quoteIdentifier, sqlLiteral } from '../../../packages/db/src/schema/index.js'; // not yet re-exported
import { sqliteDb } from '../helpers/sqlite.js';

describe('DDL literals and names (T-IN-2)', () => {
  it.each(["x'); DROP TABLE users; --", "'", "\\'", 'a\'\'b', ' ', 'é́'])('DEFAULT %j round-trips as data', (value) => {
    const db = sqliteDb();
    db.raw.exec(`CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT DEFAULT ${sqlLiteral(value, 'v')})`);
    db.raw.exec('INSERT INTO t DEFAULT VALUES');
    expect((db.raw.prepare('SELECT v FROM t').get() as { v: string }).v).toBe(value);
    expect(db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()).toEqual([{ name: 't' }]);
  });

  it('NUL, NaN, Infinity and objects are refused as defaults', () => {
    for (const v of ['a\u0000b', Number.NaN, Infinity, { toString: () => '1' }]) expect(() => sqlLiteral(v as never, 'v')).toThrow();
  });

  it.each(['users; DROP TABLE x', 'a"b', 'a b', '', 'x'.repeat(129)])('table/column name %j is refused', (name) => {
    expect(() => quoteIdentifier(name)).toThrow();
    const schema = createSchema();
    expect(() => schema.create(name, (t) => t.id())).toThrow();
    expect(() => createSchema().create('ok', (t) => t.string(name))).toThrow();
  });
});
