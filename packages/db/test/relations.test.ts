import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import {
  Builder,
  Model,
  belongsTo,
  belongsToMany,
  configureModels,
  createDatabase,
  hasMany,
  resetModelConfig,
  type Database,
} from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `
CREATE TABLE clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT, password_hash TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER, titulo TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
CREATE TABLE tags (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT, secreto TEXT, deleted_at TEXT);
CREATE TABLE post_tag (post_id INTEGER NOT NULL, tag_id INTEGER NOT NULL CHECK (tag_id > 0), PRIMARY KEY (post_id, tag_id));
CREATE TABLE etiquetado (articulo INTEGER NOT NULL, etiqueta INTEGER NOT NULL);
`;

class Cliente extends Model {
  static override table = 'clientes';
  static override fillable = ['nombre', 'password_hash'];
  static override hidden = ['password_hash'];
  static override relations = { posts: hasMany(() => Post) };
}

class Post extends Model {
  static override table = 'posts';
  static override softDeletes = true;
  static override fillable = ['cliente_id', 'titulo'];
  static override relations = {
    cliente: belongsTo(() => Cliente),
    tags: belongsToMany(() => Tag),
    etiquetas: belongsToMany(() => Tag, { table: 'etiquetado', foreignPivotKey: 'articulo', relatedPivotKey: 'etiqueta' }),
  };
}

class Tag extends Model {
  static override table = 'tags';
  static override timestamps = false;
  static override softDeletes = true;
  static override fillable = ['nombre', 'secreto'];
  static override hidden = ['secreto'];
  static override relations = { posts: belongsToMany(() => Post) };
}

let db: Database;
let log: string[];

beforeEach(() => {
  const fake = createFakeD1(SCHEMA);
  db = createDatabase(fake.d1);
  log = fake.log;
  configureModels({ now: () => new Date('2026-11-28T12:00:00.000Z') });
});
afterEach(() => resetModelConfig());

async function seed(): Promise<{ ana: Cliente; beto: Cliente; p1: Post; p2: Post; p3: Post; t1: Tag; t2: Tag; t3: Tag }> {
  const ana = await Cliente.create(db, { nombre: 'Ana', password_hash: 'hash-ana' });
  const beto = await Cliente.create(db, { nombre: 'Beto', password_hash: 'hash-beto' });
  const p1 = await Post.create(db, { cliente_id: 1, titulo: 'uno' });
  const p2 = await Post.create(db, { cliente_id: 1, titulo: 'dos' });
  const p3 = await Post.create(db, { cliente_id: 2, titulo: 'tres' });
  const t1 = await Tag.create(db, { nombre: 'rojo', secreto: 's1' });
  const t2 = await Tag.create(db, { nombre: 'verde', secreto: 's2' });
  const t3 = await Tag.create(db, { nombre: 'azul', secreto: 's3' });
  return { ana, beto, p1, p2, p3, t1, t2, t3 };
}

const names = (list: unknown): unknown[] => (list as Model[]).map((m) => m.attributes['nombre'] ?? m.attributes['titulo']);

describe('with() · eager loading', () => {
  it('belongsTo: one query for all rows, instances or null', async () => {
    await seed();
    await Post.create(db, { titulo: 'huérfano' });
    const before = log.length;
    const posts = await Post.query(db).with('cliente').orderBy('id').get();
    expect(log.length - before).toBe(2); // posts + clientes, not one per post
    expect(posts.map((p) => (p['cliente'] as Cliente | null)?.attributes['nombre'] ?? null)).toEqual(['Ana', 'Ana', 'Beto', null]);
    expect(posts[0]?.['cliente']).toBeInstanceOf(Cliente);
  });

  it('hasMany: arrays per parent, soft-deleted children excluded, [] when none', async () => {
    const { p2 } = await seed();
    await p2.delete();
    await Cliente.create(db, { nombre: 'Caro' });
    const clientes = await Cliente.query(db).with('posts').orderBy('id').get();
    expect(clientes.map((c) => names(c['posts']))).toEqual([['uno'], ['tres'], []]);
  });

  it('belongsToMany through the default pivot (post_tag), soft-deleted related excluded', async () => {
    const { p1, p2, t3 } = await seed();
    await p1.belongsToMany(Tag).attach([1, 2, 3]);
    await p2.belongsToMany(Tag).attach(2);
    await t3.delete();
    const before = log.length;
    const posts = await Post.query(db).with('tags').orderBy('id').get();
    expect(log.length - before).toBe(3); // posts + pivot + tags
    expect(posts.map((p) => names(p['tags']))).toEqual([['rojo', 'verde'], ['verde'], []]);
  });

  it('belongsToMany with a custom pivot table and keys', async () => {
    await seed();
    await db.batch([
      { sql: 'INSERT INTO etiquetado (articulo, etiqueta) VALUES (?, ?)', params: [1, 3] },
      { sql: 'INSERT INTO etiquetado (articulo, etiqueta) VALUES (?, ?)', params: [3, 1] },
    ]);
    const posts = await Post.query(db).with('etiquetas').orderBy('id').get();
    expect(posts.map((p) => names(p['etiquetas']))).toEqual([['azul'], [], ['rojo']]);
  });

  it('nested relations with dotted names, and several at once', async () => {
    const { p1, p3 } = await seed();
    await p1.belongsToMany(Tag).attach([1]);
    await p3.belongsToMany(Tag).attach([2, 3]);
    const clientes = await Cliente.query(db).with('posts.tags', 'posts.cliente').orderBy('id').get();
    const anaPosts = clientes[0]?.['posts'] as Post[];
    expect(names(anaPosts)).toEqual(['uno', 'dos']);
    expect(names(anaPosts[0]?.attributes['tags'])).toEqual(['rojo']);
    expect((anaPosts[0]?.attributes['cliente'] as Cliente).attributes['nombre']).toBe('Ana');
    expect(names((clientes[1]?.['posts'] as Post[])[0]?.attributes['tags'])).toEqual(['verde', 'azul']);
  });

  it('first(), firstOrFail() and paginate() load too; an empty result runs no relation query', async () => {
    await seed();
    const first = await Post.query(db).with('cliente').where('titulo', 'tres').firstOrFail();
    expect((first['cliente'] as Cliente).attributes['nombre']).toBe('Beto');
    const page = await Post.query(db).with('cliente').orderBy('id').paginate(1, 2);
    expect(page.data.map((p) => (p['cliente'] as Cliente).attributes['nombre'])).toEqual(['Ana', 'Ana']);
    const before = log.length;
    expect(await Post.query(db).with('cliente').where('titulo', 'nada').get()).toEqual([]);
    expect(log.length - before).toBe(1);
  });

  it('load() on an instance', async () => {
    const { p1 } = await seed();
    await p1.belongsToMany(Tag).attach([2]);
    await p1.load('cliente', 'tags');
    expect((p1.attributes['cliente'] as Cliente).attributes['nombre']).toBe('Ana');
    expect(names(p1.attributes['tags'])).toEqual(['verde']);
  });

  it('chunks keys so no statement goes over D1 100 bound parameters', async () => {
    const statements: { sql: string; params: (string | number)[] }[] = [];
    for (let i = 1; i <= 250; i++) statements.push({ sql: 'INSERT INTO clientes (nombre) VALUES (?)', params: [`c${i}`] });
    for (let i = 1; i <= 250; i++) statements.push({ sql: 'INSERT INTO posts (cliente_id, titulo) VALUES (?, ?)', params: [i, `p${i}`] });
    await db.batch(statements);
    const before = log.length;
    const posts = await Post.query(db).with('cliente').get();
    const sent = log.slice(before);
    expect(sent).toHaveLength(1 + 3); // 250 keys in chunks of 90
    for (const sql of sent) expect(sql.split('?').length - 1).toBeLessThanOrEqual(100);
    expect(posts.every((p) => p['cliente'] instanceof Cliente)).toBe(true);
    expect((posts[249]?.['cliente'] as Cliente).attributes['nombre']).toBe('c250');
  });

  it('security: hidden attributes of loaded relations never serialise', async () => {
    const { p1 } = await seed();
    await p1.belongsToMany(Tag).attach([1]);
    const rows = await Post.query(db).with('cliente', 'tags').get();
    const json = JSON.stringify(rows);
    expect(json).not.toContain('hash-ana');
    expect(json).not.toContain('password_hash');
    expect(json).not.toContain('s1');
    const post = Post.hydrate(db, rows[0]!);
    const out = post.toJSON();
    expect(out['cliente']).toEqual(expect.objectContaining({ nombre: 'Ana' }));
    expect(out['cliente']).not.toHaveProperty('password_hash');
    expect(out['tags']).toEqual([{ id: 1, nombre: 'rojo', deleted_at: null }]);
    expect(JSON.stringify(post)).not.toContain('hash-ana');
  });

  it('security: unknown relation names are refused before any query (incl. prototype keys)', async () => {
    const before = log.length;
    for (const bad of ['nope', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'cliente; DROP TABLE posts', '', '.cliente']) {
      expect(() => Post.query(db).with(bad)).toThrow(AppError);
    }
    expect(() => new Builder(db, 'posts').with('cliente')).toThrow(AppError);
    expect(log.length).toBe(before);
    const p = await Post.create(db, { titulo: 'x' });
    await expect(p.load('constructor')).rejects.toMatchObject({ messageKey: 'db.errors.unknown_relation' });
  });

  it('an unknown nested relation is refused when it is reached', async () => {
    await seed();
    await expect(Cliente.query(db).with('posts.nope').get()).rejects.toMatchObject({ messageKey: 'db.errors.unknown_relation' });
  });
});

describe('belongsToMany · query and pivot writes', () => {
  it('queries the related rows through the pivot with a bound subquery', async () => {
    const { p1 } = await seed();
    await p1.belongsToMany(Tag).attach([1, 3]);
    const q = p1.belongsToMany(Tag);
    expect(q.toSql()).toEqual({
      sql: 'SELECT * FROM "tags" WHERE ("id" IN (SELECT "tag_id" FROM "post_tag" WHERE "post_id" = ?)) AND "deleted_at" IS NULL',
      params: [1],
    });
    expect((await q.orderBy('id').get()).map((t) => t['nombre'])).toEqual(['rojo', 'azul']);
    expect(await p1.belongsToMany(Tag).where('nombre', 'azul').count()).toBe(1);
    expect(await p1.belongsToMany(Tag).relatedIds()).toEqual([1, 3]);
  });

  it('works from the other side (tag.belongsToMany(Post)) with the same pivot', async () => {
    const { p1, p3, t2 } = await seed();
    await p1.belongsToMany(Tag).attach(2);
    await p3.belongsToMany(Tag).attach(2);
    expect((await t2.belongsToMany(Post).orderBy('id').get()).map((p) => p['titulo'])).toEqual(['uno', 'tres']);
  });

  it('attach skips links that exist; detach removes some or all', async () => {
    const { p1 } = await seed();
    const tags = p1.belongsToMany(Tag);
    expect(await tags.attach([1, 2, 2])).toBe(2);
    expect(await tags.attach([2, 3])).toBe(1);
    expect(await tags.relatedIds()).toEqual([1, 2, 3]);
    expect(await tags.detach([3, 99])).toBe(1);
    expect(await tags.relatedIds()).toEqual([1, 2]);
    expect(await tags.detach()).toBe(2);
    expect(await tags.relatedIds()).toEqual([]);
  });

  it('sync leaves exactly the given ids', async () => {
    const { p1, p2 } = await seed();
    await p2.belongsToMany(Tag).attach([1]);
    await p1.belongsToMany(Tag).attach([1, 2]);
    expect(await p1.belongsToMany(Tag).sync([2, 3])).toEqual({ attached: [3], detached: [1] });
    expect(await p1.belongsToMany(Tag).relatedIds()).toEqual([2, 3]);
    expect(await p2.belongsToMany(Tag).relatedIds()).toEqual([1]); // other parents untouched
    expect(await p1.belongsToMany(Tag).sync([])).toEqual({ attached: [], detached: [2, 3] });
  });

  it('sync is all or nothing (one D1 batch)', async () => {
    const { p1 } = await seed();
    await p1.belongsToMany(Tag).attach([1, 2]);
    await expect(p1.belongsToMany(Tag).sync([3, -1])).rejects.toThrow(); // CHECK (tag_id > 0) fails
    expect(await p1.belongsToMany(Tag).relatedIds()).toEqual([1, 2]);
  });

  it('pivot writes refuse null or object ids; hostile key names are refused', async () => {
    const { p1 } = await seed();
    await expect(p1.belongsToMany(Tag).attach([null])).rejects.toThrow(AppError);
    await expect(p1.belongsToMany(Tag).attach([{} as unknown as number])).rejects.toThrow(AppError);
    expect(() => p1.belongsToMany(Tag, { table: 'post_tag; DROP TABLE posts' })).toThrow(AppError);
    expect(() => p1.belongsToMany(Tag, { relatedPivotKey: 'tag_id) OR (1=1' })).toThrow(AppError);
  });

  it('whereInQuery only takes a Builder (no raw SQL)', () => {
    const raw = { toSql: () => ({ sql: '1) OR (1=1', params: [] }) } as unknown as Builder;
    expect(() => new Builder(db, 'posts').whereInQuery('id', raw)).toThrow(AppError);
    expect(new Builder(db, 'posts').whereInQuery('id', new Builder(db, 'post_tag').select('post_id').where('tag_id', 2)).toSql()).toEqual({
      sql: 'SELECT * FROM "posts" WHERE "id" IN (SELECT "post_id" FROM "post_tag" WHERE "tag_id" = ?)',
      params: [2],
    });
  });
});
