/** SEC-004 (owner scope vs orWhere, grouping) and SEC-005 (hidden on Model.query reads). */
import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { Builder, Model, belongsToMany, createDatabase, type Database } from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `
CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT, remember_token TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
CREATE TABLE note_user (note_id INTEGER, user_id INTEGER);
INSERT INTO users (id, email, password_hash, remember_token) VALUES (1, 'ana@x.test', 'pbkdf2$ana', 'rt-ana'), (2, 'bob@x.test', 'pbkdf2$bob', 'rt-bob');
INSERT INTO notes (id, user_id, title, body) VALUES (1, 1, 'ana diary', 'private ana'), (2, 2, 'bob diary', 'private bob'), (3, 2, 'bob plans', 'secret bob'), (4, 1, 'ana plans', 'secret ana');
INSERT INTO note_user (note_id, user_id) VALUES (1, 1), (1, 2);
`;

class User extends Model {
  static override table = 'users';
  static override fillable = ['email'];
  static override hidden = ['password_hash', 'remember_token'];
  static override relations = { notes: belongsToMany(() => Note) };
}
class Note extends Model {
  static override table = 'notes';
  static override softDeletes = true;
  static override fillable = ['title', 'body'];
  static override relations = { users: belongsToMany(() => User) };
}

function setup(): Database {
  return createDatabase(createFakeD1(SCHEMA).d1);
}
const ids = (rows: readonly Record<string, unknown>[]): unknown[] => rows.map((r) => r['id']);

describe('SEC-004 · orWhere binds to the condition before it', () => {
  it('where(A).where(B).orWhere(C) is A AND (B OR C)', async () => {
    const db = setup();
    const q = Note.query(db).where('user_id', 1).where('title', 'like', '%diary%').orWhere('body', 'like', '%secret%');
    expect(q.toSql().sql).toBe('SELECT * FROM "notes" WHERE "user_id" = ? AND ("title" LIKE ? ESCAPE \'\\\' OR "body" LIKE ? ESCAPE \'\\\') AND "deleted_at" IS NULL');
    expect(ids(await q.orderBy('id').get())).toEqual([1, 4]); // never bob's 2 or 3
  });

  it('several orWhere join the same group; a later where opens a new one', () => {
    const db = setup();
    const { sql, params } = new Builder(db, 'notes').where('a', 1).orWhere('b', '=', 2).orWhere('c', '=', 3).where('d', 4).toSql();
    expect(sql).toBe('SELECT * FROM "notes" WHERE ("a" = ? OR "b" = ? OR "c" = ?) AND "d" = ?');
    expect(params).toEqual([1, 2, 3, 4]);
  });

  it('an orWhere with nothing before it is a plain condition', () => {
    expect(new Builder(setup(), 'notes').orWhere('a', '=', 1).toSql().sql).toBe('SELECT * FROM "notes" WHERE "a" = ?');
  });

  it('update / delete / count carry the same grouping', async () => {
    const db = setup();
    const q = () => new Builder(db, 'notes').where('user_id', 1).where('title', 'like', '%x%').orWhere('body', 'like', '%secret%');
    expect(await q().count()).toBe(1);
    expect(await q().update({ title: 'touched' })).toBe(1);
    expect(await q().forceDelete()).toBe(1);
    expect(ids(await new Builder(db, 'notes').orderBy('id').get())).toEqual([1, 2, 3]);
  });
});

describe('SEC-004 · where(fn) groups', () => {
  it('compiles a parenthesised group with bound params in order', () => {
    const db = setup();
    const { sql, params } = new Builder(db, 'notes')
      .where('user_id', 1)
      .where((q) => q.where('title', 'like', '%a%').where('body', 'like', '%b%'))
      .orWhere((q) => q.where('title', 'c').where('body', 'd'))
      .toSql();
    expect(sql).toBe('SELECT * FROM "notes" WHERE "user_id" = ? AND (("title" LIKE ? ESCAPE \'\\\' AND "body" LIKE ? ESCAPE \'\\\') OR ("title" = ? AND "body" = ?))');
    expect(params).toEqual([1, '%a%', '%b%', 'c', 'd']);
  });

  it('nested groups and empty groups', () => {
    const db = setup();
    const q = new Builder(db, 'notes').where((g) => g.where('a', 1).orWhere((h) => h.where('b', 2).where('c', 3))).where(() => undefined);
    expect(q.toSql().sql).toBe('SELECT * FROM "notes" WHERE ("a" = ? OR ("b" = ? AND "c" = ?))');
    expect(new Builder(db, 'notes').where('x', 0).orWhere((h) => h.where('y', 1)).toSql().sql).toBe(
      'SELECT * FROM "notes" WHERE ("x" = ? OR "y" = ?)',
    );
  });

  it('identifiers inside a group are validated too; a scope inside a group is refused', () => {
    const db = setup();
    expect(() => new Builder(db, 'notes').where((q) => q.where('x; DROP TABLE notes', 1))).toThrow(AppError);
    expect(() => new Builder(db, 'notes').where((q) => q.ownedBy('user_id', 1))).toThrow(AppError);
    expect(() => new Builder(db, 'notes').where('not a fn' as unknown as () => void)).toThrow(AppError);
  });
});

describe('SEC-004 · ownedBy scope', () => {
  it('is ANDed outside every user condition; an orWhere first, last or grouped cannot escape it', async () => {
    const db = setup();
    const mine = () => Note.query(db).ownedBy('user_id', 1);
    expect(ids(await mine().orWhere('user_id', '=', 2).get())).toEqual([]); // user_id = 2 AND user_id = 1
    expect(ids(await mine().where('title', 'like', '%diary%').orWhere('user_id', '=', 2).get())).toEqual([1]);
    expect(ids(await mine().where('id', 2).orWhere('id', '=', 3).get())).toEqual([]);
    expect(ids(await mine().where((q) => q.where('id', 2).orWhere('user_id', '=', 2)).get())).toEqual([]);
    expect(mine().where('id', 1).orWhere('id', '=', 3).toSql()).toEqual({
      sql: 'SELECT * FROM "notes" WHERE ("id" = ? OR "id" = ?) AND "user_id" = ? AND "deleted_at" IS NULL',
      params: [1, 3, 1],
    });
  });

  it('survives withTrashed and applies to count, paginate, update and delete', async () => {
    const db = setup();
    expect(await Note.query(db).ownedBy('user_id', 1).withTrashed().where('id', 1).orWhere('user_id', '=', 2).count()).toBe(1);
    expect((await Note.query(db).ownedBy('user_id', 1).paginate(1)).meta.total).toBe(2);
    expect(await Note.query(db).ownedBy('user_id', 1).where('id', 4).orWhere('id', '=', 2).update({ title: 'mine' })).toBe(1);
    expect(await Note.query(db).ownedBy('user_id', 1).where('id', 3).delete()).toBe(0);
    expect(await Note.query(db).ownedBy('user_id', 1).forceDelete()).toBe(2);
    expect(await Note.query(db).withTrashed().count()).toBe(2);
  });

  it('refuses a null owner and hostile column names', () => {
    const db = setup();
    expect(() => Note.query(db).ownedBy('user_id', null)).toThrow(AppError);
    expect(() => Note.query(db).ownedBy('user_id = 1 OR 1', 1)).toThrow(AppError);
  });
});

describe('SEC-005 · hidden is applied to Model.query reads', () => {
  it('get / first / firstOrFail / paginate rows never carry hidden columns', async () => {
    const db = setup();
    const json = JSON.stringify([
      await User.query(db).get(),
      await User.query(db).first(),
      await User.query(db).where('id', 2).firstOrFail(),
      (await User.query(db).paginate(1)).data,
    ]);
    expect(json).not.toContain('pbkdf2');
    expect(json).not.toContain('rt-');
    expect(json).not.toContain('password_hash');
    expect(await User.query(db).where('id', 1).first()).toEqual({ id: 1, email: 'ana@x.test', created_at: null, updated_at: null });
  });

  it('withHidden() keeps them for internal code', async () => {
    const db = setup();
    expect(await User.query(db).withHidden().where('id', 1).first()).toMatchObject({ password_hash: 'pbkdf2$ana' });
  });

  it('relation queries (hasMany / belongsToMany) strip hidden columns too', async () => {
    const db = setup();
    const note = await Note.findOrFail(db, 1);
    expect(JSON.stringify(await note.belongsToMany(User).get())).not.toContain('pbkdf2');
    const owners = await Note.findOrFail(db, 1);
    expect(JSON.stringify(await owners.hasMany(User, 'id', 'user_id').get())).not.toContain('pbkdf2');
  });

  it('instances keep the attributes (find, create) and hide them only when serialised', async () => {
    const db = setup();
    const ana = await User.findOrFail(db, 1);
    expect(ana.attributes['password_hash']).toBe('pbkdf2$ana');
    expect(JSON.stringify(ana)).not.toContain('pbkdf2');
    const viaEager = await Note.query(db).with('users').where('id', 1).firstOrFail();
    const users = viaEager['users'] as User[];
    expect(users[0]?.attributes['password_hash']).toBe('pbkdf2$ana');
    expect(JSON.stringify(viaEager)).not.toContain('pbkdf2');
  });

  it('a plain db.table() builder has no model, so nothing is hidden', async () => {
    const db = setup();
    expect(await db.table('users').where('id', 1).first()).toMatchObject({ password_hash: 'pbkdf2$ana' });
  });
});

describe('contract · db.table() (typed as the frozen QueryBuilder) has groups, ownedBy and withHidden', () => {
  it('works through the QueryBuilder type', async () => {
    const db = setup();
    const q = db
      .table('notes')
      .ownedBy('user_id', 1)
      .where((g) => g.where('title', 'like', '%diary%').orWhere('body', 'like', '%secret%'))
      .withHidden();
    expect(q.toSql()).toEqual({
      sql: 'SELECT * FROM "notes" WHERE ("title" LIKE ? ESCAPE \'\\\' OR "body" LIKE ? ESCAPE \'\\\') AND "user_id" = ?',
      params: ['%diary%', '%secret%', 1],
    });
    expect(ids(await q.orderBy('id').get())).toEqual([1, 4]);
    expect(ids(await db.table('notes').where('id', 2).orWhere((g) => g.where('id', 3)).orderBy('id').get())).toEqual([2, 3]);
  });
});
