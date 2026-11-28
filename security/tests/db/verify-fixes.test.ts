/** Red-team verification of SEC-004 (owner scope) and SEC-005 (hidden), beyond the flipped tests. */
import { describe, expect, it } from 'vitest';
import { belongsTo, hasMany, Model } from '@solobrand/db';
import { sqliteDb } from '../helpers/sqlite.js';

const db = () =>
  sqliteDb([
    'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT, created_at TEXT, updated_at TEXT)',
    'CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, secret TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT)',
    "INSERT INTO users (id, email, password_hash) VALUES (1, 'ana@x.test', 'pbkdf2_ana'), (2, 'bob@x.test', 'pbkdf2_bob')",
    "INSERT INTO notes (id, user_id, title, body, secret) VALUES (1, 1, 'ana', 'x', 's1'), (2, 2, 'bob', 'match', 's2'), (3, 2, 'bob2', 'match', 's3')",
    "UPDATE notes SET deleted_at = '2026-01-01' WHERE id = 3",
  ]);

class User extends Model {
  static override table = 'users';
  static override hidden = ['password_hash'];
  static override relations = { notes: hasMany(() => Note) };
}
class Note extends Model {
  static override table = 'notes';
  static override softDeletes = true;
  static override fillable = ['title', 'body'];
  static override hidden = ['secret'];
  static override relations = { user: belongsTo(() => User) };
}

const ids = (rows: readonly unknown[]) => rows.map((r) => (r as { id: number }).id).sort();

describe('SEC-004 verify: nothing widens ownedBy', () => {
  it.each([
    ['orWhere chain', (q: ReturnType<typeof Note.query>) => q.where('title', 'like', '%').orWhere('body', '=', 'match')],
    ['orWhere group', (q: ReturnType<typeof Note.query>) => q.orWhere((g) => g.where('id', '>', 0).orWhere('id', '<', 0))],
    ['orWhere first', (q: ReturnType<typeof Note.query>) => q.orWhere('body', '=', 'match')],
    ['withTrashed + or', (q: ReturnType<typeof Note.query>) => q.withTrashed().orWhere('user_id', '=', 2)],
    ['nested groups', (q: ReturnType<typeof Note.query>) => q.where((g) => g.where((h) => h.orWhere('id', '=', 2).orWhere('id', '=', 3)))],
  ])('%s: ana sees only her rows', async (_w, widen) => {
    const rows = await widen(Note.query(db()).ownedBy('user_id', 1)).get();
    expect(rows.every((r) => (r as { user_id: number }).user_id === 1)).toBe(true);
    // and the unscoped query WOULD have returned bob's rows (the attack is real):
    expect((await widen(Note.query(db()).withTrashed()).get()).some((r) => (r as { user_id: number }).user_id === 2)).toBe(true);
  });

  it('count / paginate / update / delete with a limit respect the scope too', async () => {
    const d = db();
    expect(await Note.query(d).ownedBy('user_id', 1).orWhere('user_id', '=', 2).count()).toBe(0);
    expect((await Note.query(d).ownedBy('user_id', 1).orWhere('user_id', '=', 2).paginate(1)).meta.total).toBe(0);
    expect(await Note.query(d).ownedBy('user_id', 1).orWhere('id', '=', 2).limit(10).update({ title: 'pwned' })).toBe(0);
    expect((d.raw.prepare('SELECT title FROM notes WHERE id = 2').get() as { title: string }).title).toBe('bob');
    expect(await Note.query(d).ownedBy('user_id', 1).orWhere('id', '=', 2).forceDelete()).toBe(0);
    expect(d.raw.prepare('SELECT COUNT(*) AS n FROM notes WHERE user_id = 2').get()).toEqual({ n: 2 });
  });

  it('a plain where(owner).where(a).orWhere(b) is also safe now (groups bind tighter than the owner)', async () => {
    const rows = await Note.query(db()).where('user_id', 1).where('title', 'like', '%').orWhere('body', '=', 'match').get();
    expect(ids(rows)).toEqual([1]);
  });

  it('ownedBy refuses a hostile column', () => {
    expect(() => Note.query(db()).ownedBy('user_id OR 1=1', 1)).toThrow();
  });
});

describe('SEC-005 verify: hidden never serialized on any read path', () => {
  const leaks = (v: unknown) => /pbkdf2_|"secret":|s[123]"/.test(JSON.stringify(v));

  it.each([
    ['get', async () => User.query(db()).get()],
    ['first', async () => User.query(db()).first()],
    ['firstOrFail', async () => User.query(db()).where('id', 1).firstOrFail()],
    ['paginate', async () => User.query(db()).paginate(1)],
    ['find', async () => User.find(db(), 1)],
    ['eager belongsTo', async () => Note.query(db()).with('user').get()],
    ['eager hasMany (nested back)', async () => User.query(db()).with('notes.user').get()],
    ['load()', async () => (await Note.find(db(), 1))!.load('user')],
  ])('%s', async (_w, read) => {
    expect(leaks(await read())).toBe(false);
  });

  it('withHidden() is an explicit opt-in (and only then the hash appears)', async () => {
    expect(JSON.stringify(await User.query(db()).withHidden().get())).toContain('pbkdf2_ana');
  });
});
