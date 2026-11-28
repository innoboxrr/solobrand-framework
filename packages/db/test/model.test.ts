import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, type Logger } from '@solobrand/core';
import { Model, configureModels, createDatabase, resetModelConfig, type Database } from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `
CREATE TABLE clientes (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, password_hash TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE reservas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER, fecha TEXT, personas INTEGER, total_cents INTEGER,
  confirmada INTEGER NOT NULL DEFAULT 0, extras TEXT, nota TEXT, is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT, updated_at TEXT, deleted_at TEXT
);
CREATE TABLE tags (slug TEXT PRIMARY KEY, label TEXT);
`;

interface ClienteAttrs {
  readonly [k: string]: unknown;
  id: number;
  nombre: string;
  password_hash: string | null;
}

class Cliente extends Model<ClienteAttrs> {
  static override table = 'clientes';
  static override fillable = ['nombre', 'password_hash'];
  static override hidden = ['password_hash'];
}

interface ReservaAttrs {
  readonly [k: string]: unknown;
  id: number;
  cliente_id: number;
  fecha: Date;
  personas: number;
  total_cents: number;
  confirmada: boolean;
  extras: unknown;
}

class Reserva extends Model<ReservaAttrs> {
  static override table = 'reservas';
  static override softDeletes = true;
  static override fillable = ['cliente_id', 'fecha', 'personas', 'total_cents', 'confirmada', 'extras', 'nota'];
  static override casts = { fecha: 'datetime', personas: 'integer', total_cents: 'money', confirmada: 'boolean', extras: 'json', nota: 'string' } as const;
}

class Tag extends Model {
  static override table = 'tags';
  static override primaryKey = 'slug';
  static override timestamps = false;
  static override fillable = ['slug', 'label'];
}

const NOW = new Date('2026-11-28T15:30:00.000Z');
let db: Database;
let log: string[];

beforeEach(() => {
  const fake = createFakeD1(SCHEMA);
  db = createDatabase(fake.d1);
  log = fake.log;
  configureModels({ now: () => NOW });
});
afterEach(() => resetModelConfig());

function fakeLogger(): Logger & { warn: ReturnType<typeof vi.fn> } {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe('Model · create / find', () => {
  it('create inserts, stamps timestamps in UTC ISO and returns the stored row', async () => {
    const c = await Cliente.create(db, { nombre: 'Ana' });
    expect(c).toBeInstanceOf(Cliente);
    expect(c.attributes.id).toBe(1);
    const raw = await db.first('SELECT * FROM clientes WHERE id = 1');
    expect(raw).toMatchObject({ nombre: 'Ana', created_at: '2026-11-28T15:30:00.000Z', updated_at: '2026-11-28T15:30:00.000Z' });
    expect(c.attributes['created_at']).toEqual(NOW);
  });

  it('timestamps are UTC ISO even for a date built in another offset', async () => {
    configureModels({ now: () => new Date('2026-11-28T10:00:00-06:00') });
    await Cliente.create(db, { nombre: 'Ana' });
    expect(await db.first('SELECT created_at FROM clientes')).toEqual({ created_at: '2026-11-28T16:00:00.000Z' });
  });

  it('security: attributes outside fillable are dropped, never written (id, is_admin, timestamps)', async () => {
    const r = await Reserva.create(db, {
      id: 999,
      is_admin: 1,
      created_at: '1999-01-01T00:00:00.000Z',
      deleted_at: '2000-01-01T00:00:00.000Z',
      personas: 2,
    } as Record<string, unknown>);
    const raw = await db.first<Record<string, unknown>>('SELECT * FROM reservas');
    expect(raw).toMatchObject({ id: 1, is_admin: 0, created_at: NOW.toISOString(), deleted_at: null, personas: 2 });
    expect(r.attributes.id).toBe(1);
  });

  it('dropped attributes are reported through the logger hook in dev', async () => {
    const logger = fakeLogger();
    configureModels({ logger, dev: true });
    await Cliente.create(db, { nombre: 'Ana', id: 5, role: 'admin' } as Record<string, unknown>);
    expect(logger.warn).toHaveBeenCalledWith('db.mass_assignment.discarded', { model: 'Cliente', table: 'clientes', attributes: ['id', 'role'] });
  });

  it('nothing is reported outside dev, nor when nothing is dropped', async () => {
    const logger = fakeLogger();
    configureModels({ logger, dev: false });
    await Cliente.create(db, { nombre: 'Ana', id: 5 } as Record<string, unknown>);
    configureModels({ dev: true });
    await Cliente.create(db, { nombre: 'Beto' });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('find / findOrFail', async () => {
    await Cliente.create(db, { nombre: 'Ana' });
    expect((await Cliente.find(db, 1))?.attributes.nombre).toBe('Ana');
    expect(await Cliente.find(db, 2)).toBeNull();
    const error = await Cliente.findOrFail(db, 2).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'not_found', status: 404 });
  });

  it('a non-integer primary key works (slug), and timestamps can be off', async () => {
    const t = await Tag.create(db, { slug: 'vip', label: 'VIP' });
    expect(t.getKey()).toBe('vip');
    expect((await Tag.findOrFail(db, 'vip')).attributes['label']).toBe('VIP');
    expect(log.some((sql) => sql.includes('created_at'))).toBe(false);
  });

  it('query(db) applies casts and supports paginate', async () => {
    for (let i = 1; i <= 3; i++) await Reserva.create(db, { cliente_id: 1, personas: i, confirmada: i % 2 === 1, total_cents: i * 100 });
    const page = await Reserva.query<ReservaAttrs>(db).where('cliente_id', 1).orderBy('id').paginate(1, 2);
    expect(page.meta).toEqual({ page: 1, perPage: 2, total: 3, lastPage: 2 });
    expect(page.data[0]?.confirmada).toBe(true);
    expect(page.data[1]?.confirmada).toBe(false);
    const models = Reserva.hydrateMany(db, page.data);
    expect(models[0]).toBeInstanceOf(Reserva);
  });

  it('a model without a table is refused', () => {
    class Broken extends Model {}
    expect(() => Broken.query(db)).toThrow(AppError);
  });
});

describe('Model · casts', () => {
  it('round-trips integer, boolean 0/1, datetime, json, money and string', async () => {
    const fecha = new Date('2026-12-24T20:00:00.000Z');
    const r = await Reserva.create(db, {
      cliente_id: 1,
      fecha,
      personas: '4',
      total_cents: 125_000,
      confirmada: true,
      extras: { mesa: 'terraza', sillas: [1, 2] },
      nota: 42,
    });
    const raw = await db.first<Record<string, unknown>>('SELECT * FROM reservas');
    expect(raw).toMatchObject({
      fecha: '2026-12-24T20:00:00.000Z',
      personas: 4,
      total_cents: 125000,
      confirmada: 1,
      extras: '{"mesa":"terraza","sillas":[1,2]}',
      nota: '42',
    });
    expect(r.attributes.fecha).toEqual(fecha);
    expect(r.attributes.personas).toBe(4);
    expect(r.attributes.confirmada).toBe(true);
    expect(r.attributes.extras).toEqual({ mesa: 'terraza', sillas: [1, 2] });
  });

  it('a datetime string is normalised to UTC ISO', async () => {
    await Reserva.create(db, { fecha: '2026-12-24T14:00:00-06:00' });
    expect(await db.first('SELECT fecha FROM reservas')).toEqual({ fecha: '2026-12-24T20:00:00.000Z' });
  });

  it('nulls stay null', async () => {
    const r = await Reserva.create(db, { fecha: null, extras: null });
    expect(r.attributes.fecha).toBeNull();
    expect(r.attributes.extras).toBeNull();
  });

  it.each([12.5, 0.1, '1250', Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60])('security: money rejects %j (integer minor units only)', async (bad) => {
    const error = await Reserva.create(db, { total_cents: bad }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'validation_failed', errors: { total_cents: ['db.errors.money_not_integer'] } });
    expect(await db.first('SELECT COUNT(*) AS n FROM reservas')).toEqual({ n: 0 });
  });

  it('integer, boolean and datetime reject garbage', async () => {
    await expect(Reserva.create(db, { personas: 2.5 })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Reserva.create(db, { personas: '2; DROP' })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Reserva.create(db, { confirmada: 'yes' })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Reserva.create(db, { fecha: 'not a date' })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Reserva.create(db, { nota: { a: 1 } })).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('an uncast object value is refused rather than stringified', async () => {
    await expect(Cliente.create(db, { nombre: { toString: () => 'x' } } as Record<string, unknown>)).rejects.toThrow(AppError);
  });
});

describe('Model · serialisation', () => {
  it('security: hidden attributes never reach toJSON / JSON.stringify', async () => {
    const c = await Cliente.create(db, { nombre: 'Ana', password_hash: 'pbkdf2$secret' });
    expect(c.attributes.password_hash).toBe('pbkdf2$secret');
    expect(c.toJSON()).not.toHaveProperty('password_hash');
    expect(JSON.stringify(c)).not.toContain('secret');
    expect(JSON.stringify([c])).not.toContain('password_hash');
    expect(c.toJSON()).toMatchObject({ id: 1, nombre: 'Ana', created_at: '2026-11-28T15:30:00.000Z' });
  });
});

describe('Model · update / delete', () => {
  it('update honours fillable, touches updated_at and reloads', async () => {
    const c = await Cliente.create(db, { nombre: 'Ana' });
    configureModels({ now: () => new Date('2026-11-29T00:00:00.000Z') });
    await c.update({ nombre: 'Ana María', id: 77 } as Record<string, unknown>);
    expect(c.attributes.nombre).toBe('Ana María');
    expect(c.attributes.id).toBe(1);
    expect(await db.first('SELECT id, updated_at, created_at FROM clientes')).toEqual({
      id: 1,
      updated_at: '2026-11-29T00:00:00.000Z',
      created_at: '2026-11-28T15:30:00.000Z',
    });
  });

  it('update with nothing fillable runs no query', async () => {
    const c = await Cliente.create(db, { nombre: 'Ana' });
    const before = log.length;
    await c.update({ id: 3 } as Record<string, unknown>);
    expect(log.length).toBe(before);
  });

  it('builder update on a model touches updated_at and encodes casts', async () => {
    await Reserva.create(db, { personas: 1 });
    configureModels({ now: () => new Date('2026-12-01T00:00:00.000Z') });
    expect(await Reserva.query(db).where('id', 1).update({ confirmada: true })).toBe(1);
    expect(await db.first('SELECT confirmada, updated_at FROM reservas')).toEqual({ confirmada: 1, updated_at: '2026-12-01T00:00:00.000Z' });
  });

  it('delete removes the row on a model without soft deletes', async () => {
    const c = await Cliente.create(db, { nombre: 'Ana' });
    expect(await c.delete()).toBe(true);
    expect(await Cliente.find(db, 1)).toBeNull();
  });

  it('soft delete: hidden from queries and find, visible withTrashed/onlyTrashed, restorable', async () => {
    const a = await Reserva.create(db, { personas: 1 });
    await Reserva.create(db, { personas: 2 });
    expect(await a.delete()).toBe(true);
    expect(a.trashed()).toBe(true);
    expect(await db.first('SELECT deleted_at FROM reservas WHERE id = 1')).toEqual({ deleted_at: NOW.toISOString() });
    expect(await Reserva.find(db, 1)).toBeNull();
    expect(await Reserva.query(db).count()).toBe(1);
    expect(await Reserva.query(db).withTrashed().count()).toBe(2);
    expect((await Reserva.query(db).onlyTrashed().get()).map((r) => r['id'])).toEqual([1]);
    expect(await a.restore()).toBe(true);
    expect(a.trashed()).toBe(false);
    expect(await Reserva.query(db).count()).toBe(2);
    expect(await a.forceDelete()).toBe(true);
    expect(await Reserva.query(db).withTrashed().count()).toBe(1);
  });

  it('builder delete() on a soft-deleting model soft-deletes', async () => {
    await Reserva.create(db, { personas: 1 });
    expect(await Reserva.query(db).where('personas', 1).delete()).toBe(1);
    expect(await db.first('SELECT COUNT(*) AS n FROM reservas')).toEqual({ n: 1 });
    expect(await Reserva.query(db).count()).toBe(0);
  });

  it('an instance built with new is detached until attach(db)', async () => {
    const c = new Cliente({ id: 1, nombre: 'x', password_hash: null });
    await expect(c.delete()).rejects.toMatchObject({ messageKey: 'db.errors.model_detached' });
    await Cliente.create(db, { nombre: 'x' });
    expect(await c.attach(db).delete()).toBe(true);
  });
});

describe('Model · relations', () => {
  it('belongsTo and hasMany with default keys', async () => {
    const ana = await Cliente.create(db, { nombre: 'Ana' });
    const beto = await Cliente.create(db, { nombre: 'Beto' });
    await Reserva.create(db, { cliente_id: ana.attributes.id, personas: 2 });
    const r2 = await Reserva.create(db, { cliente_id: ana.attributes.id, personas: 4 });
    await Reserva.create(db, { cliente_id: beto.attributes.id, personas: 6 });
    await r2.delete();

    const owner = await r2.belongsTo(Cliente);
    expect(owner).toBeInstanceOf(Cliente);
    expect(owner?.attributes.nombre).toBe('Ana');

    const reservas = await ana.hasMany(Reserva).orderBy('id').get();
    expect(reservas.map((r) => r.personas)).toEqual([2]);
    expect(await ana.hasMany(Reserva).withTrashed().count()).toBe(2);
  });

  it('explicit keys, and a null foreign key gives null', async () => {
    const ana = await Cliente.create(db, { nombre: 'Ana' });
    const r = await Reserva.create(db, { cliente_id: ana.attributes.id });
    expect((await r.belongsTo(Cliente, 'cliente_id', 'id'))?.attributes.id).toBe(1);
    expect(await ana.hasMany(Reserva, 'cliente_id', 'id').count()).toBe(1);
    const orphan = await Reserva.create(db, { cliente_id: null });
    expect(await orphan.belongsTo(Cliente)).toBeNull();
  });

  it('a hostile foreign key name is rejected', async () => {
    const ana = await Cliente.create(db, { nombre: 'Ana' });
    expect(() => ana.hasMany(Reserva, 'cliente_id OR 1=1')).toThrow(AppError);
  });
});
