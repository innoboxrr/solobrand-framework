/** Regressions for security/AUDIT-2026-11-28.md (F2 db migrations): AUD-02 and AUD-03. */
import { AppError } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import type { Database, Migration } from '../contracts.js';
import { createMigrator, LEDGER_TABLE } from './index.js';
import { sqliteDatabase } from './sqlite-database.testkit.js';

const asDb = (d: ReturnType<typeof sqliteDatabase>): Database => d as unknown as Database;

const createUsers: Migration = {
  name: '2026_11_27_000001_create_users',
  up: (s) => s.create('users', (t) => { t.id(); t.string('email'); }),
  down: (s) => s.drop('users'),
};
const createPosts: Migration = {
  name: '2026_11_27_000002_create_posts',
  up: (s) => s.create('posts', (t) => { t.id(); t.foreignId('user_id').constrained(); t.text('title').nullable(); }),
  down: (s) => s.drop('posts'),
};
/** Dropping an FK column: SQLite cannot, so the schema builder rebuilds `posts`. */
const dropPostUser: Migration = {
  name: '2026_11_28_000001_drop_posts_user',
  up: (s) => s.table('posts', (t) => t.dropColumn('user_id')),
  down: (s) => s.table('posts', (t) => t.foreignId('user_id').constrained().nullable()),
};
/** Adds a nullable FK with ALTER; its down() drops it, which needs a rebuild. */
const addEditor: Migration = {
  name: '2026_11_28_000002_add_posts_editor',
  up: (s) => s.table('posts', (t) => t.foreignId('editor_id').constrained('users').nullable()),
  down: (s) => s.table('posts', (t) => t.dropColumn('editor_id')),
};

async function rejection(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('did not reject');
}

function seeded() {
  const d = sqliteDatabase();
  return d;
}

describe('AUD-02 · orphaned ledger rows', () => {
  it('migrate() and pending() refuse while an applied migration is gone from the code', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    d.raw.prepare('INSERT INTO users (email) VALUES (?)').run('a@x.test');
    d.raw.prepare('INSERT INTO posts (user_id, title) VALUES (1, ?)').run('keep me');
    // createPosts was deleted from the code; a later migration rebuilds `posts` from a state that lacks it.
    const migrator = createMigrator(asDb(d), [createUsers, dropPostUser]);
    const e = await rejection(migrator.migrate());
    expect(e).toMatchObject({ code: 'invalid_state', messageKey: 'db.migrations.orphaned', params: { name: createPosts.name } });
    expect((await rejection(migrator.pending())).messageKey).toBe('db.migrations.orphaned');
    expect(d.columns('posts')).toEqual(['id', 'user_id', 'title']);
    expect(d.raw.prepare('SELECT title FROM posts').all()).toEqual([{ title: 'keep me' }]);
    // status() still lists it, so the deploy can see why.
    expect((await migrator.status()).map((s) => s.name)).toContain(createPosts.name);
  });
});

describe('AUD-02 · drift between the live table and the replayed state', () => {
  it('a rebuild is refused when the live table has a column the migrations do not know', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    d.raw.exec(`ALTER TABLE posts ADD COLUMN notes TEXT`); // added by hand, outside the migrations
    d.raw.prepare('INSERT INTO users (email) VALUES (?)').run('a@x.test');
    d.raw.prepare('INSERT INTO posts (user_id, title, notes) VALUES (1, ?, ?)').run('t', 'precious');
    const e = await rejection(createMigrator(asDb(d), [createUsers, createPosts, dropPostUser]).migrate());
    expect(e).toMatchObject({ code: 'invalid_state', messageKey: 'db.migrations.schema_drift', params: { table: 'posts', extra: 'notes', missing: '-' } });
    expect(d.raw.prepare('SELECT notes FROM posts').all()).toEqual([{ notes: 'precious' }]);
    expect(d.raw.prepare(`SELECT name FROM "${LEDGER_TABLE}"`).all()).toHaveLength(2);
  });

  it('a rebuild is refused when a live child the migrations do not know would cascade', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    d.raw.exec(`CREATE TABLE comments (id INTEGER PRIMARY KEY, post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE, body TEXT)`);
    d.raw.prepare('INSERT INTO users (email) VALUES (?)').run('a@x.test');
    d.raw.prepare('INSERT INTO posts (user_id) VALUES (1)').run();
    d.raw.prepare('INSERT INTO comments (post_id, body) VALUES (1, ?)').run('survives');
    const e = await rejection(createMigrator(asDb(d), [createUsers, createPosts, dropPostUser]).migrate());
    expect(e).toMatchObject({ messageKey: 'db.schema.rebuild_would_cascade', params: { table: 'posts', child: 'comments', action: 'CASCADE' } });
    expect(d.raw.prepare('SELECT body FROM comments').all()).toEqual([{ body: 'survives' }]);
  });

  it('rollback() checks drift too', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    await createMigrator(asDb(d), [createUsers, createPosts, addEditor]).migrate();
    d.raw.exec(`ALTER TABLE posts ADD COLUMN notes TEXT`);
    const e = await rejection(createMigrator(asDb(d), [createUsers, createPosts, addEditor]).rollback());
    expect(e.messageKey).toBe('db.migrations.schema_drift');
    expect(d.columns('posts')).toContain('notes');
  });

  it('without drift the rebuild still runs and keeps the rows', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    d.raw.prepare('INSERT INTO users (email) VALUES (?)').run('a@x.test');
    d.raw.prepare('INSERT INTO posts (user_id, title) VALUES (1, ?)').run('t');
    expect(await createMigrator(asDb(d), [createUsers, createPosts, dropPostUser]).migrate()).toEqual([dropPostUser.name]);
    expect(d.columns('posts')).toEqual(['id', 'title']);
    expect(d.raw.prepare('SELECT title FROM posts').all()).toEqual([{ title: 't' }]);
  });
});

describe('AUD-03 · a rebuild keeps the AUTOINCREMENT counter', () => {
  const seq = (d: ReturnType<typeof sqliteDatabase>, table: string): unknown =>
    (d.raw.prepare('SELECT seq FROM sqlite_sequence WHERE name = ?').get(table) as { seq: number } | undefined)?.seq;

  it('ids of deleted rows are not handed out again', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    d.raw.prepare('INSERT INTO users (email) VALUES (?)').run('a@x.test');
    for (const t of ['a', 'b', 'c']) d.raw.prepare('INSERT INTO posts (user_id, title) VALUES (1, ?)').run(t);
    d.raw.prepare('DELETE FROM posts WHERE id = 3').run();
    expect(seq(d, 'posts')).toBe(3);
    await createMigrator(asDb(d), [createUsers, createPosts, dropPostUser]).migrate();
    expect(seq(d, 'posts')).toBe(3);
    const r = d.raw.prepare('INSERT INTO posts (title) VALUES (?)').run('new');
    expect(Number(r.lastInsertRowid)).toBe(4);
    expect(d.tables()).not.toContain('__sb_rebuild_seq_posts');
  });

  it('also when every row was deleted before the rebuild', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts]).migrate();
    d.raw.prepare('INSERT INTO users (email) VALUES (?)').run('a@x.test');
    for (const t of ['a', 'b']) d.raw.prepare('INSERT INTO posts (user_id, title) VALUES (1, ?)').run(t);
    d.raw.prepare('DELETE FROM posts').run();
    await createMigrator(asDb(d), [createUsers, createPosts, dropPostUser]).migrate();
    expect(Number(d.raw.prepare('INSERT INTO posts (title) VALUES (?)').run('new').lastInsertRowid)).toBe(3);
  });

  it('a table that never had a row gets a counter of 0 and starts at 1', async () => {
    const d = seeded();
    await createMigrator(asDb(d), [createUsers, createPosts, dropPostUser]).migrate();
    expect(Number(d.raw.prepare('INSERT INTO posts (title) VALUES (?)').run('first').lastInsertRowid)).toBe(1);
  });
});
