/** T-IN-1, T-IN-2, T-IN-4, T-AC-2, T-RC-2 — the query builder and models, over real SQLite. */
import { describe, expect, it } from 'vitest';
import { Builder, dbQuoteIdentifier, MAX_PER_PAGE, Model } from '../targets.js';
import { sqliteDb } from '../helpers/sqlite.js';

const db = () =>
  sqliteDb([
    'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT, remember_token TEXT, created_at TEXT, updated_at TEXT)',
    'CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, created_at TEXT, updated_at TEXT)',
    "INSERT INTO users (id, email, password_hash, remember_token) VALUES (1, 'ana@x.test', 'pbkdf2_sha256$100000$salt$hash', 'rt-secret'), (2, 'bob@x.test', 'pbkdf2_sha256$100000$salt$hash2', 'rt2')",
    "INSERT INTO notes (id, user_id, title, body) VALUES (1, 1, 'ana diary', 'private ana'), (2, 2, 'bob diary', 'private bob'), (3, 2, 'bob plans', 'secret bob')",
  ]);

class User extends Model {
  static override table = 'users';
  static override fillable = ['email'];
  static override hidden = ['password_hash', 'remember_token'];
}
class Note extends Model {
  static override table = 'notes';
  static override fillable = ['title', 'body'];
}

describe('identifiers from the request (T-IN-2)', () => {
  const hostile = ['title; DROP TABLE notes', 'title--', 'title"', '(SELECT password_hash FROM users)', 'a.b.c', 'title asc, (select 1)', '', ' title', 'tit\u0000le'];

  it.each(hostile)('orderBy/select/where/whereNull refuse %j', (col) => {
    const q = () => new Builder(db(), 'notes');
    expect(() => q().orderBy(col)).toThrow();
    expect(() => q().select(col)).toThrow();
    expect(() => q().where(col, 1)).toThrow();
    expect(() => q().whereNull(col)).toThrow();
    expect(() => new Builder(db(), col)).toThrow();
  });

  it('orderBy direction is a closed set', () => {
    expect(() => new Builder(db(), 'notes').orderBy('title', 'asc; DROP TABLE notes' as 'asc')).toThrow();
  });

  it('operators are a closed set (no raw SQL through the operator slot)', () => {
    for (const op of ['= 1 OR 1=1 --', 'LIKE', 'glob', 'regexp', 'in (select 1)']) {
      expect(() => new Builder(db(), 'notes').where('title', op as '=', 'x')).toThrow();
    }
  });

  it('insert/update keys from the body are identifiers or refused', async () => {
    const b = new Builder(db(), 'notes');
    await expect(b.insert({ 'title) VALUES (1); DROP TABLE notes; --': 'x' } as never)).rejects.toThrow();
    await expect(new Builder(db(), 'notes').where('id', 1).update({ 'title = 1, user_id': 'x' } as never)).rejects.toThrow();
  });

  it('quoteIdentifier is the same strict allowlist', () => {
    expect(dbQuoteIdentifier('notes.title')).toBe('"notes"."title"');
    expect(() => dbQuoteIdentifier('notes"."title')).toThrow();
  });
});

describe('values (T-IN-1)', () => {
  it.each(["' OR '1'='1", '1; DROP TABLE notes', '%', "\\' --"])('a hostile value %j is bound, never interpolated', async (value) => {
    const b = new Builder(db(), 'notes').where('title', value).where('id', 'in', [value, 2]);
    const { sql, params } = b.toSql();
    expect(sql).not.toContain(value);
    expect(params).toContain(value);
    await b.get();
  });

  it('objects and arrays are refused as values (no `{"$ne":null}` operator smuggling)', () => {
    expect(() => new Builder(db(), 'notes').where('title', { $ne: null } as never)).toThrow();
    expect(() => new Builder(db(), 'notes').where('title', '=', ['a'] as never)).toThrow();
  });
});

describe('owner scope (T-AC-1, T-AC-2)', () => {
  // SEC-004: the owner filter is an ordinary AND clause; an orWhere added later binds looser
  // than it (`user_id = ? AND title LIKE ? OR body LIKE ?`), and the contract has no grouping.
  it.fails('SEC-004: a search orWhere after the owner filter never returns another user’s rows', async () => {
    const d = db();
    const q = '%diary%';
    const rows = await Note.query(d).where('user_id', 1).where('title', 'like', q).orWhere('body', 'like', '%secret%').get();
    expect(rows.every((r) => (r as { user_id: number }).user_id === 1)).toBe(true);
  });
});

describe('hidden attributes (T-IN-4)', () => {
  it('Model.toJSON drops hidden columns', async () => {
    const u = await User.find(db(), 1);
    expect(JSON.stringify(u)).not.toContain('pbkdf2');
  });

  // SEC-005: hidden is applied only by instance toJSON(); Model.query(db).get()/first()/paginate()
  // — the documented way to list rows — returns plain rows that serialize every column.
  it.fails('SEC-005: Model.query(db).paginate() never serializes hidden columns', async () => {
    const page = await User.query(db()).paginate(1);
    const json = JSON.stringify({ data: page.data });
    expect(json).not.toContain('pbkdf2');
    expect(json).not.toContain('rt-secret');
  });
});

describe('mass assignment at the model (T-IN-3)', () => {
  it('create/update drop non-fillable keys (user_id, id) even when the hueco passes the whole body', async () => {
    const d = db();
    const created = await Note.create(d, { title: 't', body: 'b', user_id: 2, id: 99 });
    const row = d.raw.prepare('SELECT * FROM notes WHERE id = ?').get(Number(created.getKey())) as { id: number; user_id: number | null };
    expect(row.id).not.toBe(99);
    expect(row.user_id).toBeNull();
    const n = await Note.find(d, 1);
    await n!.update({ user_id: 2, title: 'x' });
    expect((d.raw.prepare('SELECT user_id FROM notes WHERE id = 1').get() as { user_id: number }).user_id).toBe(1);
  });
});

describe('pagination (T-RC-2)', () => {
  it.each([1e9, -1, Number.NaN, Infinity, 0])('perPage %s is clamped', async (perPage) => {
    const page = await Note.query(db()).paginate(1, perPage);
    expect(page.meta.perPage).toBeGreaterThanOrEqual(1);
    expect(page.meta.perPage).toBeLessThanOrEqual(MAX_PER_PAGE);
  });

  it.each([-1, 1.5, Number.NaN, 1e400])('limit/offset %s refused or safe', (n) => {
    expect(() => new Builder(db(), 'notes').limit(n)).toThrow();
  });
});
