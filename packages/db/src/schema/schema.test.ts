import { AppError } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import type { Blueprint } from '../contracts.js';
import { sqliteDatabase } from '../migrations/sqlite-database.testkit.js';
import { createSchema, guessTable, indexName, quoteIdentifier, REBUILD_PREFIX, schemaMessages, SchemaState, sqlLiteral } from './index.js';

type Db = ReturnType<typeof sqliteDatabase>;

async function run(db: Db, sql: readonly string[]): Promise<void> {
  await db.batch(sql.map((s) => ({ sql: s })));
}

function users(state = new SchemaState()) {
  const schema = createSchema(state);
  schema.create('users', (t) => {
    t.id();
    t.string('email').unique();
    t.string('name', 80);
    t.timestamps();
  });
  return schema;
}

function errorKey(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return e.messageKey;
    throw e;
  }
  throw new Error('did not throw');
}

describe('Schema.create', () => {
  it('generates DDL that SQLite runs, Laravel style', async () => {
    const db = sqliteDatabase();
    const schema = users();
    schema.create('bookings', (t) => {
      t.id();
      t.foreignId('user_id').constrained().cascadeOnDelete();
      t.string('customer');
      t.text('notes').nullable();
      t.integer('party_size').default(2);
      t.bigInteger('visits').default(0);
      t.boolean('confirmed').default(false);
      t.datetime('date').index();
      t.date('day').nullable();
      t.json('extras').nullable();
      t.money('total_cents');
      t.timestamps();
      t.softDeletes();
      t.unique(['user_id', 'date']);
    });
    await run(db, schema.toSql());
    expect(db.tables()).toEqual(['bookings', 'users']);
    expect(db.columns('bookings')).toEqual([
      'id', 'user_id', 'customer', 'notes', 'party_size', 'visits', 'confirmed', 'date', 'day', 'extras', 'total_cents',
      'created_at', 'updated_at', 'deleted_at',
    ]);
    expect(db.indexes('users')).toEqual(['users_email_unique']);
    expect(db.indexes('bookings')).toEqual(['bookings_date_index', 'bookings_user_id_date_unique']);
    expect(schema.toSql()[0]).toContain('"id" INTEGER PRIMARY KEY AUTOINCREMENT');
  });

  it('id is autoincrement, timestamps and softDeletes are nullable, defaults apply', async () => {
    const db = sqliteDatabase();
    const schema = createSchema();
    schema.create('t', (t) => {
      t.id();
      t.integer('n').default(7);
      t.boolean('b').default(true);
      t.string('s').default("it's");
      t.timestamps();
      t.softDeletes();
    });
    await run(db, schema.toSql());
    db.raw.prepare('INSERT INTO t DEFAULT VALUES').run();
    db.raw.prepare('INSERT INTO t DEFAULT VALUES').run();
    expect(db.raw.prepare('SELECT * FROM t').all()).toEqual([
      { id: 1, n: 7, b: 1, s: "it's", created_at: null, updated_at: null, deleted_at: null },
      { id: 2, n: 7, b: 1, s: "it's", created_at: null, updated_at: null, deleted_at: null },
    ]);
  });

  it('string enforces its length with a CHECK', async () => {
    const db = sqliteDatabase();
    const schema = createSchema();
    schema.create('t', (t) => {
      t.string('code', 3);
      t.string('maybe', 2).nullable();
    });
    await run(db, schema.toSql());
    db.raw.prepare("INSERT INTO t (code, maybe) VALUES ('abc', NULL)").run();
    expect(() => db.raw.prepare("INSERT INTO t (code) VALUES ('abcd')").run()).toThrow(/CHECK/);
    expect(() => db.raw.prepare("INSERT INTO t (code, maybe) VALUES ('a', 'xyz')").run()).toThrow(/CHECK/);
  });

  it('money is an integer: a fraction or text is refused by the database', async () => {
    const db = sqliteDatabase();
    const schema = createSchema();
    schema.create('t', (t) => {
      t.money('total_cents');
      t.money('tip_cents').nullable();
    });
    await run(db, schema.toSql());
    const ins = db.raw.prepare('INSERT INTO t (total_cents, tip_cents) VALUES (?, ?)');
    ins.run(1999, null);
    ins.run(12.0, 5); // 12.0 is integral: INTEGER affinity stores 12
    expect(() => ins.run(19.99, null)).toThrow(/CHECK/);
    expect(() => ins.run('abc', null)).toThrow(/CHECK/);
    expect(() => ins.run(1, 0.5)).toThrow(/CHECK/);
    expect(() => db.raw.prepare('INSERT INTO t (tip_cents) VALUES (1)').run()).toThrow(/NOT NULL/);
    expect(db.raw.prepare('SELECT total_cents FROM t').all()).toEqual([{ total_cents: 1999 }, { total_cents: 12 }]);
  });

  it('boolean only takes 0/1 and json must be valid', async () => {
    const db = sqliteDatabase();
    const schema = createSchema();
    schema.create('t', (t) => {
      t.boolean('b');
      t.json('j').nullable();
    });
    await run(db, schema.toSql());
    db.raw.prepare(`INSERT INTO t (b, j) VALUES (1, '{"a":1}')`).run();
    expect(() => db.raw.prepare('INSERT INTO t (b) VALUES (2)').run()).toThrow(/CHECK/);
    expect(() => db.raw.prepare(`INSERT INTO t (b, j) VALUES (0, '{nope')`).run()).toThrow();
  });

  it('foreignId: constrained() guesses the table, FK is enforced, cascade and null on delete work', async () => {
    const db = sqliteDatabase();
    const schema = users();
    schema.create('categories', (t) => t.id());
    schema.create('posts', (t) => {
      t.id();
      t.foreignId('user_id').constrained().cascadeOnDelete();
      t.foreignId('category_id').constrained().nullOnDelete().nullable();
      t.foreignId('editor_id').constrained('users', 'id').nullable();
      // Laravel order type-checks: nullable() keeps the ForeignDefinition.
      t.foreignId('reviewer_id').nullable().index().constrained('users').nullOnDelete();
    });
    await run(db, schema.toSql());
    expect(guessTable('category_id')).toBe('categories');
    expect(schema.toSql().join('\n')).toContain('"reviewer_id" INTEGER CHECK (typeof("reviewer_id") IN (\'integer\', \'null\')) REFERENCES "users" ("id") ON DELETE SET NULL');
    db.raw.exec(`INSERT INTO users (email, name) VALUES ('a@x', 'A'), ('b@x', 'B'); INSERT INTO categories DEFAULT VALUES;`);
    db.raw.exec('INSERT INTO posts (user_id, category_id, editor_id) VALUES (1, 1, 2)');
    expect(() => db.raw.exec('INSERT INTO posts (user_id) VALUES (99)')).toThrow(/FOREIGN KEY/);
    db.raw.exec('DELETE FROM categories');
    expect(db.raw.prepare('SELECT category_id FROM posts').get()).toEqual({ category_id: null });
    expect(() => db.raw.exec('DELETE FROM users WHERE id = 2')).toThrow(/FOREIGN KEY/); // editor: no action
    db.raw.exec('UPDATE posts SET editor_id = NULL; DELETE FROM users WHERE id = 1');
    expect(db.raw.prepare('SELECT count(*) AS n FROM posts').get()).toEqual({ n: 0 });
  });

  it('refuses mistakes at definition time', () => {
    const s = createSchema();
    expect(errorKey(() => s.create('t', (t) => t.foreignId('x_id').cascadeOnDelete()))).toBe('db.schema.on_delete_needs_constrained');
    expect(errorKey(() => s.create('t', (t) => t.foreignId('x_id').constrained().nullOnDelete()))).toBe('db.schema.null_on_delete_needs_nullable');
    expect(errorKey(() => s.create('t', (t) => { t.string('a'); t.text('a'); }))).toBe('db.schema.duplicate_column');
    expect(errorKey(() => s.create('t', (t) => t.string('a', 0)))).toBe('db.schema.invalid_length');
    expect(errorKey(() => s.create('t', (t) => t.index(['nope'])))).toBe('db.schema.unknown_column');
    expect(errorKey(() => s.create('t', (t) => t.unique([])))).toBe('db.schema.empty_index');
    expect(errorKey(() => s.create('t', (t) => t.dropColumn('a')))).toBe('db.schema.drop_in_create');
    expect(errorKey(() => s.create(`${REBUILD_PREFIX}x`, (t) => t.id()))).toBe('db.schema.invalid_identifier');
    s.create('t', (t) => t.id());
    expect(errorKey(() => s.create('t', (t) => t.id()))).toBe('db.schema.table_exists');
  });
});

describe('identifier and literal safety (DDL has no bound params)', () => {
  it('refuses any table, column or index name that is not a plain identifier', () => {
    const s = createSchema();
    for (const bad of ['users; DROP TABLE x', 'a"b', 'a b', '1abc', '', 'x--', 'é']) {
      expect(errorKey(() => s.create(bad, (t) => t.id()))).toBe('db.schema.invalid_identifier');
      expect(errorKey(() => s.create('ok', (t) => t.string(bad)))).toBe('db.schema.invalid_identifier');
      expect(errorKey(() => s.drop(bad))).toBe('db.schema.invalid_identifier');
    }
    expect(errorKey(() => s.create('ok', (t) => { t.id(); t.index(['id'], 'x"; DROP TABLE y; --'); }))).toBe('db.schema.invalid_identifier');
    expect(errorKey(() => s.create('ok', (t) => t.foreignId('u_id').constrained('users"--')))).toBe('db.schema.invalid_identifier');
    expect(quoteIdentifier('users')).toBe('"users"');
  });

  it('a string default cannot break out of its literal', async () => {
    const db = sqliteDatabase();
    const s = createSchema();
    const evil = "x'); DROP TABLE victims; --";
    s.create('victims', (t) => t.id());
    s.create('t', (t) => t.text('a').default(evil));
    await run(db, s.toSql());
    db.raw.exec('INSERT INTO t DEFAULT VALUES');
    expect(db.raw.prepare('SELECT a FROM t').get()).toEqual({ a: evil });
    expect(db.tables()).toContain('victims');
  });

  it('refuses non-finite numbers and NUL bytes as defaults', () => {
    expect(errorKey(() => sqlLiteral(Number.NaN, 'c'))).toBe('db.schema.invalid_default');
    expect(errorKey(() => sqlLiteral(Number.POSITIVE_INFINITY, 'c'))).toBe('db.schema.invalid_default');
    expect(errorKey(() => sqlLiteral('a\u0000b', 'c'))).toBe('db.schema.invalid_default');
    expect(sqlLiteral(true, 'c')).toBe('1');
    expect(sqlLiteral(null, 'c')).toBe('NULL');
  });
});

describe('Schema.table (alterations)', () => {
  it('adds columns and indexes with ALTER', async () => {
    const db = sqliteDatabase();
    const s = users();
    s.table('users', (t) => {
      t.string('phone', 20).nullable().unique();
      t.integer('karma').default(0);
      t.index(['name']);
    });
    await run(db, s.toSql());
    expect(s.toSql().some((q) => q.startsWith('ALTER TABLE "users" ADD COLUMN "phone"'))).toBe(true);
    expect(db.columns('users')).toEqual(['id', 'email', 'name', 'created_at', 'updated_at', 'phone', 'karma']);
    expect(db.indexes('users')).toEqual(['users_email_unique', 'users_name_index', 'users_phone_unique']);
  });

  it('drops an indexed column natively: its indexes go first, rows survive', async () => {
    const db = sqliteDatabase();
    const first = users();
    await run(db, first.toSql());
    db.raw.exec(`INSERT INTO users (email, name) VALUES ('a@x', 'A')`);
    const s = createSchema(first.state);
    s.table('users', (t) => t.dropColumn('email'));
    expect(s.toSql()).toEqual(['DROP INDEX "users_email_unique"', 'ALTER TABLE "users" DROP COLUMN "email"']);
    await run(db, s.toSql());
    expect(db.columns('users')).toEqual(['id', 'name', 'created_at', 'updated_at']);
    expect(db.raw.prepare('SELECT name FROM users').all()).toEqual([{ name: 'A' }]);
  });

  it('rebuilds the table to drop a foreign key column, keeping rows, checks and indexes', async () => {
    const db = sqliteDatabase();
    const first = users();
    first.create('posts', (t) => {
      t.id();
      t.foreignId('user_id').constrained();
      t.string('title', 5).index();
      t.money('price_cents');
    });
    await run(db, first.toSql());
    db.raw.exec(`INSERT INTO users (email, name) VALUES ('a@x', 'A'); INSERT INTO posts (user_id, title, price_cents) VALUES (1, 'hi', 100)`);
    const s = createSchema(first.state);
    s.table('posts', (t) => t.dropColumn('user_id'));
    expect(s.toSql()[0]).toBe('PRAGMA defer_foreign_keys = ON');
    await run(db, s.toSql());
    expect(db.columns('posts')).toEqual(['id', 'title', 'price_cents']);
    expect(db.raw.pragma('foreign_key_check')).toEqual([]);
    expect(db.indexes('posts')).toEqual(['posts_title_index']);
    expect(db.raw.prepare('SELECT * FROM posts').all()).toEqual([{ id: 1, title: 'hi', price_cents: 100 }]);
    expect(() => db.raw.exec(`INSERT INTO posts (title, price_cents) VALUES ('toolong', 1)`)).toThrow(/CHECK/);
    expect(() => db.raw.exec(`INSERT INTO posts (title, price_cents) VALUES ('ok', 1.5)`)).toThrow(/CHECK/);
    expect(db.tables().some((t) => t.startsWith(REBUILD_PREFIX))).toBe(false);
  });

  it('a NOT NULL column without default needs a rebuild; with rows present it fails whole', async () => {
    const db = sqliteDatabase();
    const first = users();
    first.create('posts', (t) => { t.id(); t.foreignId('user_id').constrained(); });
    await run(db, first.toSql());
    db.raw.exec(`INSERT INTO users (email, name) VALUES ('a@x', 'A'); INSERT INTO posts (user_id) VALUES (1)`);
    const s = createSchema(first.state.clone());
    s.table('users', (t) => t.string('role', 10)); // NOT NULL without default: ALTER cannot
    // …and with a row present the copy fails: the whole batch rolls back.
    expect(s.toSql()[0]).toBe('PRAGMA defer_foreign_keys = ON');
    await expect(run(db, s.toSql())).rejects.toThrow(/NOT NULL/);
    expect(db.columns('users')).toEqual(['id', 'email', 'name', 'created_at', 'updated_at']);

    // With a default ALTER can, and the existing rows get it.
    const s3 = createSchema(first.state.clone());
    s3.table('users', (t) => t.string('role', 10).default('member'));
    expect(s3.toSql()[0]).toMatch(/^ALTER TABLE/);
    await run(db, s3.toSql());
    expect(db.raw.prepare('SELECT role FROM users').get()).toEqual({ role: 'member' });
  });

  it('rebuilds a parent whose children reference it without ON DELETE action: children keep rows and FK', async () => {
    const db = sqliteDatabase();
    const first = createSchema();
    first.create('teams', (t) => t.id());
    first.create('users', (t) => { t.id(); t.foreignId('team_id').constrained(); t.string('name'); });
    first.create('posts', (t) => { t.id(); t.foreignId('user_id').constrained(); });
    await run(db, first.toSql());
    db.raw.exec(`INSERT INTO teams DEFAULT VALUES; INSERT INTO users (team_id, name) VALUES (1, 'A'); INSERT INTO posts (user_id) VALUES (1)`);
    const s = createSchema(first.state.clone());
    s.table('users', (t) => t.dropColumn('team_id'));
    await run(db, s.toSql());
    expect(db.columns('users')).toEqual(['id', 'name']);
    expect(db.raw.prepare('SELECT * FROM posts').all()).toEqual([{ id: 1, user_id: 1 }]);
    expect(db.raw.pragma('foreign_key_check')).toEqual([]);
    expect(() => db.raw.exec('INSERT INTO posts (user_id) VALUES (42)')).toThrow(/FOREIGN KEY/);
    db.raw.exec(`INSERT INTO users (name) VALUES ('B')`);
    expect(db.raw.prepare('SELECT max(id) AS m FROM users').get()).toEqual({ m: 2 });
  });

  it('refuses a rebuild that would fire ON DELETE CASCADE / SET NULL on a child (data loss)', () => {
    for (const child of [
      (t: Blueprint) => { t.id(); t.foreignId('user_id').constrained().cascadeOnDelete(); },
      (t: Blueprint) => { t.id(); t.foreignId('user_id').constrained().nullOnDelete().nullable(); },
    ]) {
      const first = users();
      first.create('posts', child);
      const s = createSchema(first.state);
      expect(errorKey(() => s.table('users', (t) => t.string('role')))).toBe('db.schema.rebuild_would_cascade');
      expect(s.toSql()).toEqual([]);
    }
  });

  it('proves why: the textbook rebuild (drop old, rename new) inside a transaction wipes cascade children', async () => {
    const db = sqliteDatabase();
    db.raw.exec('CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p (id) ON DELETE CASCADE)');
    db.raw.exec('INSERT INTO p VALUES (1); INSERT INTO c VALUES (1, 1)');
    await run(db, ['PRAGMA defer_foreign_keys = ON', 'CREATE TABLE n (id INTEGER PRIMARY KEY)', 'INSERT INTO n SELECT id FROM p', 'DROP TABLE p', 'ALTER TABLE n RENAME TO p']);
    expect(db.raw.prepare('SELECT count(*) AS n FROM c').get()).toEqual({ n: 0 });
  });

  it('on a table it does not know: does what ALTER can, refuses what needs a rebuild', async () => {
    const db = sqliteDatabase();
    db.raw.exec('CREATE TABLE legacy (id INTEGER PRIMARY KEY, a TEXT, b TEXT)');
    const s = createSchema();
    s.table('legacy', (t) => { t.dropColumn('b'); t.text('c').nullable(); });
    await run(db, s.toSql());
    expect(db.columns('legacy')).toEqual(['id', 'a', 'c']);
    expect(errorKey(() => createSchema().table('legacy', (t) => t.integer('n')))).toBe('db.schema.rebuild_needs_state');
  });

  it('refuses dropping a column it knows is not there', () => {
    const s = users();
    expect(errorKey(() => s.table('users', (t) => t.dropColumn('nope')))).toBe('db.schema.unknown_column');
  });
});

describe('drop, dropIfExists, rename', () => {
  it('runs on SQLite and keeps the state in step', async () => {
    const db = sqliteDatabase();
    const s = users();
    s.create('posts', (t) => { t.id(); t.foreignId('user_id').constrained(); });
    s.rename('users', 'members');
    s.dropIfExists('ghosts');
    await run(db, s.toSql());
    expect(db.tables()).toEqual(['members', 'posts']);
    expect(s.state.get('posts')?.columns[1]?.references?.table).toBe('members');
    expect(String(db.raw.prepare(`SELECT sql FROM sqlite_master WHERE name = 'posts'`).pluck().get())).toContain('"members"');
    const d = createSchema(s.state);
    d.drop('posts');
    await run(db, d.toSql());
    expect(db.tables()).toEqual(['members']);
    expect(d.state.get('posts')).toBeUndefined();
    expect(errorKey(() => d.rename('members', 'members'))).toBe('db.schema.table_exists');
  });
});

describe('helpers', () => {
  it('indexName follows Laravel', () => {
    expect(indexName('bookings', ['user_id', 'date'], false)).toBe('bookings_user_id_date_index');
    expect(indexName('users', ['email'], true)).toBe('users_email_unique');
  });

  it('every message key exists in es and en', () => {
    expect(Object.keys(schemaMessages.es).sort()).toEqual(Object.keys(schemaMessages.en).sort());
  });
});

describe('Schema.raw', () => {
  it('adds one statement in order, without its trailing semicolon, and SQLite runs it', async () => {
    const db = sqliteDatabase();
    const schema = users();
    schema.raw('  CREATE TABLE IF NOT EXISTS "counters" ("key" TEXT PRIMARY KEY NOT NULL, "n" INTEGER NOT NULL);  ');
    schema.raw('CREATE TABLE IF NOT EXISTS "counters" ("key" TEXT PRIMARY KEY NOT NULL, "n" INTEGER NOT NULL)');
    const sql = schema.toSql();
    expect(sql.at(-2)).toBe('CREATE TABLE IF NOT EXISTS "counters" ("key" TEXT PRIMARY KEY NOT NULL, "n" INTEGER NOT NULL)');
    expect(sql[0]).toContain('CREATE TABLE "users"');
    await run(db, sql);
    expect(await db.first(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'counters'`)).not.toBeNull();
  });

  it('refuses an empty statement', () => {
    expect(errorKey(() => createSchema().raw('  ;  '))).toBe('db.schema.raw_empty');
    expect(errorKey(() => createSchema().raw(''))).toBe('db.schema.raw_empty');
  });

  it('does not touch the schema state', () => {
    const schema = createSchema();
    schema.raw('CREATE TABLE "x" ("a" INTEGER)');
    expect(schema.state.names()).toEqual([]);
  });
});

describe('renameColumn (P24-135): ALTER … RENAME COLUMN, and the state follows', () => {
  it('renames in place: rows, index and children REFERENCES follow; later migrations see the new name', async () => {
    const db = sqliteDatabase();
    const first = users();
    first.create('posts', (t) => {
      t.id();
      t.foreignId('user_id').constrained();
      t.string('titulo', 10).index();
    });
    await run(db, first.toSql());
    db.raw.exec(`INSERT INTO users (email, name) VALUES ('a@x', 'A'); INSERT INTO posts (user_id, titulo) VALUES (1, 'hi')`);

    const s = createSchema(first.state);
    s.table('posts', (t) => t.renameColumn('titulo', 'title'));
    s.table('users', (t) => t.renameColumn('id', 'user_key'));
    expect(s.toSql()).toEqual(['ALTER TABLE "posts" RENAME COLUMN "titulo" TO "title"', 'ALTER TABLE "users" RENAME COLUMN "id" TO "user_key"']);
    await run(db, s.toSql());
    expect(db.columns('posts')).toEqual(['id', 'user_id', 'title']);
    expect(db.raw.prepare('SELECT title FROM posts').all()).toEqual([{ title: 'hi' }]);
    expect(() => db.raw.exec(`INSERT INTO posts (user_id, title) VALUES (1, 'way too long title')`)).toThrow(/CHECK/);

    const posts = s.state.get('posts');
    expect(posts?.columns.map((c) => c.name)).toEqual(['id', 'user_id', 'title']);
    expect(posts?.columns.find((c) => c.name === 'title')).toMatchObject({ kind: 'string', length: 10 });
    expect(posts?.indexes).toEqual([{ name: 'posts_titulo_index', columns: ['title'], unique: false }]);
    expect(posts?.columns.find((c) => c.name === 'user_id')?.references).toMatchObject({ table: 'users', column: 'user_key' });

    // A later rebuild of posts (drop the FK column) works from the followed state, keeping rows.
    const later = createSchema(s.state);
    later.table('posts', (t) => t.dropColumn('user_id'));
    await run(db, later.toSql());
    expect(db.raw.prepare('SELECT * FROM posts').all()).toEqual([{ id: 1, title: 'hi' }]);
    expect(db.indexes('posts')).toEqual(['posts_titulo_index']);
  });

  it('rename then drop the old name in the same table() is an unknown column; target taken; inside create()', () => {
    const s = users();
    expect(errorKey(() => s.table('users', (t) => t.renameColumn('nope', 'x')))).toBe('db.schema.unknown_column');
    expect(errorKey(() => createSchema(users().state).table('users', (t) => t.renameColumn('name', 'email')))).toBe('db.schema.duplicate_column');
    expect(errorKey(() => createSchema(users().state).table('users', (t) => { t.renameColumn('name', 'full_name'); t.dropColumn('name'); }))).toBe('db.schema.unknown_column');
    expect(errorKey(() => createSchema().create('t', (t) => { t.id(); t.renameColumn('a', 'b'); }))).toBe('db.schema.rename_in_create');
    expect(errorKey(() => createSchema(users().state).table('users', (t) => t.renameColumn('name', 'a b')))).toBe('db.schema.invalid_identifier');
    expect(schemaMessages.es['db.schema.rename_in_create']).toBeTruthy();
    expect(schemaMessages.en['db.schema.rename_in_create']).toBeTruthy();
  });

  it('a table no migration created: only the ALTER, nothing to follow', () => {
    const s = createSchema();
    s.table('legacy', (t) => t.renameColumn('nombre', 'name'));
    expect(s.toSql()).toEqual(['ALTER TABLE "legacy" RENAME COLUMN "nombre" TO "name"']);
  });
});
