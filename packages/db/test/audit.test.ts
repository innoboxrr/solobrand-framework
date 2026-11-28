/** Regressions for security/AUDIT-2026-11-28.md (F2 db queries + models): AUD-01, AUD-04, AUD-06, AUD-09. */
import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { Builder, MAX_PER_PAGE, Model, belongsToMany, createDatabase, escapeLike, maxPage, type Database } from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT);
CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE note_user (note_id INTEGER, user_id INTEGER);
CREATE TABLE things (id INTEGER PRIMARY KEY, fecha TEXT, "toString" TEXT, "constructor" TEXT, created_at TEXT, updated_at TEXT);
INSERT INTO users (id, email) VALUES (1, 'ana@x.test'), (2, 'bob@x.test');
INSERT INTO notes (id, user_id, title, body) VALUES
  (1, 1, 'ana diary', 'private ana'), (2, 2, 'bob diary', 'private bob'), (3, 2, 'bob plans', 'secret bob'),
  (4, 1, '100% done', 'a_b'), (5, 1, '1000 done', 'axb');
INSERT INTO note_user (note_id, user_id) VALUES (1, 1), (4, 1), (2, 2), (3, 2);
`;

class User extends Model {
  static override table = 'users';
  static override timestamps = false;
  static override relations = { notes: belongsToMany(() => Note) };
}
class Note extends Model {
  static override table = 'notes';
  static override fillable = ['title', 'body'];
}

function setup(): Database {
  return createDatabase(createFakeD1(SCHEMA).d1);
}
const ids = (rows: readonly Record<string, unknown>[]): unknown[] => rows.map((r) => r['id']).sort();

describe('AUD-01 · the relation constraint is a scope', () => {
  it('ana.hasMany(Note).orWhere(...) never returns bob’s notes', async () => {
    const db = setup();
    const ana = await User.findOrFail(db, 1);
    const rows = await ana.hasMany(Note).where('title', 'like', '%diary%').orWhere('body', 'like', '%secret%').get();
    expect(ids(rows)).toEqual([1]);
    expect(ids(await ana.hasMany(Note).orWhere('user_id', '=', 2).get())).toEqual([]);
    expect(await ana.hasMany(Note).orWhere('id', '=', 3).update({ title: 'x' })).toBe(0);
    expect(await ana.hasMany(Note).orWhere('id', '=', 3).count()).toBe(0);
  });

  it('ana.belongsToMany(Note).orWhere(...) never returns bob’s notes', async () => {
    const db = setup();
    const ana = await User.findOrFail(db, 1);
    expect(ids(await ana.belongsToMany(Note).orWhere('body', 'like', '%bob%').get())).toEqual([]);
    expect(ids(await ana.belongsToMany(Note).where('id', 1).orWhere('id', '=', 2).get())).toEqual([1]);
    expect(ana.belongsToMany(Note).orWhere('id', '=', 2).toSql().sql).toBe(
      'SELECT * FROM "notes" WHERE "id" = ? AND "id" IN (SELECT "note_id" FROM "note_user" WHERE "user_id" = ?)',
    );
  });

  it('whereInQuery({ scope: true }) is ANDed outside the user conditions', () => {
    const db = setup();
    const sub = new Builder(db, 'note_user').select('note_id').where('user_id', 1);
    expect(new Builder(db, 'notes').whereInQuery('id', sub, { scope: true }).orWhere('id', '=', 2).toSql().sql).toBe(
      'SELECT * FROM "notes" WHERE "id" = ? AND "id" IN (SELECT "note_id" FROM "note_user" WHERE "user_id" = ?)',
    );
  });
});

describe('AUD-04 · casts are validated', () => {
  it('an unknown cast throws when the model is used, instead of storing NULL', async () => {
    const db = setup();
    class Typo extends Model {
      static override table = 'things';
      static override fillable = ['fecha'];
      static override casts = { fecha: 'date' } as unknown as Readonly<Record<string, 'datetime'>>;
    }
    await expect(Typo.create(db, { fecha: '2026-11-28' })).rejects.toMatchObject({ code: 'internal', messageKey: 'db.errors.invalid_cast' });
    expect(() => Typo.query(db)).toThrow(AppError);
    expect(await db.first('SELECT COUNT(*) AS n FROM things')).toEqual({ n: 0 });
  });

  it('a non-string cast is refused too', () => {
    class Bad extends Model {
      static override table = 'things';
      static override casts = { fecha: 42 } as unknown as Readonly<Record<string, 'datetime'>>;
    }
    expect(() => Bad.query(setup())).toThrow(AppError);
  });

  it('columns named like Object.prototype members are stored, not turned into NULL', async () => {
    const db = setup();
    class Thing extends Model {
      static override table = 'things';
      static override fillable = ['toString', 'constructor', 'fecha'];
    }
    const t = await Thing.create(db, { toString: 'kept', constructor: 'also kept', fecha: 'x' } as Record<string, unknown>);
    expect(await db.first('SELECT "toString", "constructor", fecha FROM things')).toEqual({ toString: 'kept', constructor: 'also kept', fecha: 'x' });
    expect(t.attributes['toString']).toBe('kept');
  });
});

describe('AUD-06 · paginate never overflows the offset', () => {
  it.each([1e20, Number.MAX_SAFE_INTEGER, 2 ** 60, Number.MAX_VALUE])('paginate(%s) is an empty page, not an error', async (page) => {
    const db = setup();
    const result = await new Builder(db, 'notes').paginate(page, MAX_PER_PAGE);
    expect(result.data).toEqual([]);
    expect(result.meta.total).toBe(5);
    expect(Number.isSafeInteger((result.meta.page - 1) * result.meta.perPage)).toBe(true);
    expect(result.meta.page).toBe(maxPage(MAX_PER_PAGE));
  });
});

describe('AUD-09 · LIKE escaping', () => {
  it('every LIKE compiles with ESCAPE', () => {
    expect(new Builder(setup(), 'notes').where('title', 'like', 'a%').toSql().sql).toBe(`SELECT * FROM "notes" WHERE "title" LIKE ? ESCAPE '\\'`);
  });

  it('escapeLike makes % and _ literal', async () => {
    const db = setup();
    expect(escapeLike('100%')).toBe('100\\%');
    expect(escapeLike('a_b\\c')).toBe('a\\_b\\\\c');
    // Unescaped, "100%" matches both "100% done" and "1000 done"; escaped, only the literal one.
    expect(ids(await new Builder(db, 'notes').where('title', 'like', '100%%').get())).toEqual([4, 5]);
    expect(ids(await new Builder(db, 'notes').where('title', 'like', `${escapeLike('100%')}%`).get())).toEqual([4]);
    expect(ids(await new Builder(db, 'notes').where('body', 'like', `%${escapeLike('a_b')}%`).get())).toEqual([4]);
    expect(ids(await new Builder(db, 'notes').where('body', 'like', '%a_b%').get())).toEqual([4, 5]);
  });

  it('a search box term never acts as a wildcard', async () => {
    const db = setup();
    for (const term of ['%', '_', '%%', '\\']) {
      expect(await new Builder(db, 'notes').where('title', 'like', `%${escapeLike(term)}%`).count()).toBe(term === '%' ? 1 : 0); // only "100% done" has a literal %
    }
  });

  it('refuses a non-string', () => {
    expect(() => escapeLike(1 as unknown as string)).toThrow(AppError);
  });
});
