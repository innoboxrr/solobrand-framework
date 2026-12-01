import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, type Logger } from '@solobrand/core';
import { Model, configureModels, createDatabase, resetModelConfig, type Database } from '../src/index.js';
import { createFakeD1 } from './fake-d1.js';

const SCHEMA = `
CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, password_hash TEXT, created_at TEXT, updated_at TEXT);
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id INTEGER, date TEXT, party_size INTEGER, total_cents INTEGER,
  confirmed INTEGER NOT NULL DEFAULT 0, extras TEXT, note TEXT, is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT, updated_at TEXT, deleted_at TEXT
);
CREATE TABLE tags (slug TEXT PRIMARY KEY, label TEXT);
`;

interface CustomerAttrs {
  readonly [k: string]: unknown;
  id: number;
  name: string;
  password_hash: string | null;
}

class Customer extends Model<CustomerAttrs> {
  static override table = 'customers';
  static override fillable = ['name', 'password_hash'];
  static override hidden = ['password_hash'];
}

interface BookingAttrs {
  readonly [k: string]: unknown;
  id: number;
  customer_id: number;
  date: Date;
  party_size: number;
  total_cents: number;
  confirmed: boolean;
  extras: unknown;
}

class Booking extends Model<BookingAttrs> {
  static override table = 'bookings';
  static override softDeletes = true;
  static override fillable = ['customer_id', 'date', 'party_size', 'total_cents', 'confirmed', 'extras', 'note'];
  static override casts = { date: 'datetime', party_size: 'integer', total_cents: 'money', confirmed: 'boolean', extras: 'json', note: 'string' } as const;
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
    const c = await Customer.create(db, { name: 'Ana' });
    expect(c).toBeInstanceOf(Customer);
    expect(c.attributes.id).toBe(1);
    const raw = await db.first('SELECT * FROM customers WHERE id = 1');
    expect(raw).toMatchObject({ name: 'Ana', created_at: '2026-11-28T15:30:00.000Z', updated_at: '2026-11-28T15:30:00.000Z' });
    expect(c.attributes['created_at']).toEqual(NOW);
  });

  it('timestamps are UTC ISO even for a date built in another offset', async () => {
    configureModels({ now: () => new Date('2026-11-28T10:00:00-06:00') });
    await Customer.create(db, { name: 'Ana' });
    expect(await db.first('SELECT created_at FROM customers')).toEqual({ created_at: '2026-11-28T16:00:00.000Z' });
  });

  it('security: attributes outside fillable are dropped, never written (id, is_admin, timestamps)', async () => {
    const r = await Booking.create(db, {
      id: 999,
      is_admin: 1,
      created_at: '1999-01-01T00:00:00.000Z',
      deleted_at: '2000-01-01T00:00:00.000Z',
      party_size: 2,
    } as Record<string, unknown>);
    const raw = await db.first<Record<string, unknown>>('SELECT * FROM bookings');
    expect(raw).toMatchObject({ id: 1, is_admin: 0, created_at: NOW.toISOString(), deleted_at: null, party_size: 2 });
    expect(r.attributes.id).toBe(1);
  });

  it('dropped attributes are reported through the logger hook in dev', async () => {
    const logger = fakeLogger();
    configureModels({ logger, dev: true });
    await Customer.create(db, { name: 'Ana', id: 5, role: 'admin' } as Record<string, unknown>);
    expect(logger.warn).toHaveBeenCalledWith('db.mass_assignment.discarded', { model: 'Customer', table: 'customers', attributes: ['id', 'role'] });
  });

  it('nothing is reported outside dev, nor when nothing is dropped', async () => {
    const logger = fakeLogger();
    configureModels({ logger, dev: false });
    await Customer.create(db, { name: 'Ana', id: 5 } as Record<string, unknown>);
    configureModels({ dev: true });
    await Customer.create(db, { name: 'Beto' });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('find / findOrFail', async () => {
    await Customer.create(db, { name: 'Ana' });
    expect((await Customer.find(db, 1))?.attributes.name).toBe('Ana');
    expect(await Customer.find(db, 2)).toBeNull();
    const error = await Customer.findOrFail(db, 2).catch((e: unknown) => e);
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
    for (let i = 1; i <= 3; i++) await Booking.create(db, { customer_id: 1, party_size: i, confirmed: i % 2 === 1, total_cents: i * 100 });
    const page = await Booking.query<BookingAttrs>(db).where('customer_id', 1).orderBy('id').paginate(1, 2);
    expect(page.meta).toEqual({ page: 1, perPage: 2, total: 3, lastPage: 2 });
    expect(page.data[0]?.confirmed).toBe(true);
    expect(page.data[1]?.confirmed).toBe(false);
    const models = Booking.hydrateMany(db, page.data);
    expect(models[0]).toBeInstanceOf(Booking);
  });

  it('a model without a table is refused', () => {
    class Broken extends Model {}
    expect(() => Broken.query(db)).toThrow(AppError);
  });
});

describe('Model · casts', () => {
  it('round-trips integer, boolean 0/1, datetime, json, money and string', async () => {
    const date = new Date('2026-12-24T20:00:00.000Z');
    const r = await Booking.create(db, {
      customer_id: 1,
      date,
      party_size: '4',
      total_cents: 125_000,
      confirmed: true,
      extras: { dining_table: 'terrace', chairs: [1, 2] },
      note: 42,
    });
    const raw = await db.first<Record<string, unknown>>('SELECT * FROM bookings');
    expect(raw).toMatchObject({
      date: '2026-12-24T20:00:00.000Z',
      party_size: 4,
      total_cents: 125000,
      confirmed: 1,
      extras: '{"dining_table":"terrace","chairs":[1,2]}',
      note: '42',
    });
    expect(r.attributes.date).toEqual(date);
    expect(r.attributes.party_size).toBe(4);
    expect(r.attributes.confirmed).toBe(true);
    expect(r.attributes.extras).toEqual({ dining_table: 'terrace', chairs: [1, 2] });
  });

  it('a datetime string is normalised to UTC ISO', async () => {
    await Booking.create(db, { date: '2026-12-24T14:00:00-06:00' });
    expect(await db.first('SELECT date FROM bookings')).toEqual({ date: '2026-12-24T20:00:00.000Z' });
  });

  it('nulls stay null', async () => {
    const r = await Booking.create(db, { date: null, extras: null });
    expect(r.attributes.date).toBeNull();
    expect(r.attributes.extras).toBeNull();
  });

  it.each([12.5, 0.1, '1250', Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60])('security: money rejects %j (integer minor units only)', async (bad) => {
    const error = await Booking.create(db, { total_cents: bad }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'validation_failed', errors: { total_cents: ['db.errors.money_not_integer'] } });
    expect(await db.first('SELECT COUNT(*) AS n FROM bookings')).toEqual({ n: 0 });
  });

  it('integer, boolean and datetime reject garbage', async () => {
    await expect(Booking.create(db, { party_size: 2.5 })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Booking.create(db, { party_size: '2; DROP' })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Booking.create(db, { confirmed: 'yes' })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Booking.create(db, { date: 'not a date' })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(Booking.create(db, { note: { a: 1 } })).rejects.toMatchObject({ code: 'validation_failed' });
  });

  it('an uncast object value is refused rather than stringified', async () => {
    await expect(Customer.create(db, { name: { toString: () => 'x' } } as Record<string, unknown>)).rejects.toThrow(AppError);
  });
});

describe('Model · serialisation', () => {
  it('security: hidden attributes never reach toJSON / JSON.stringify', async () => {
    const c = await Customer.create(db, { name: 'Ana', password_hash: 'pbkdf2$secret' });
    expect(c.attributes.password_hash).toBe('pbkdf2$secret');
    expect(c.toJSON()).not.toHaveProperty('password_hash');
    expect(JSON.stringify(c)).not.toContain('secret');
    expect(JSON.stringify([c])).not.toContain('password_hash');
    expect(c.toJSON()).toMatchObject({ id: 1, name: 'Ana', created_at: '2026-11-28T15:30:00.000Z' });
  });
});

describe('Model · update / delete', () => {
  it('update honours fillable, touches updated_at and reloads', async () => {
    const c = await Customer.create(db, { name: 'Ana' });
    configureModels({ now: () => new Date('2026-11-29T00:00:00.000Z') });
    await c.update({ name: 'Ana María', id: 77 } as Record<string, unknown>);
    expect(c.attributes.name).toBe('Ana María');
    expect(c.attributes.id).toBe(1);
    expect(await db.first('SELECT id, updated_at, created_at FROM customers')).toEqual({
      id: 1,
      updated_at: '2026-11-29T00:00:00.000Z',
      created_at: '2026-11-28T15:30:00.000Z',
    });
  });

  it('update with nothing fillable runs no query', async () => {
    const c = await Customer.create(db, { name: 'Ana' });
    const before = log.length;
    await c.update({ id: 3 } as Record<string, unknown>);
    expect(log.length).toBe(before);
  });

  it('builder update on a model touches updated_at and encodes casts', async () => {
    await Booking.create(db, { party_size: 1 });
    configureModels({ now: () => new Date('2026-12-01T00:00:00.000Z') });
    expect(await Booking.query(db).where('id', 1).update({ confirmed: true })).toBe(1);
    expect(await db.first('SELECT confirmed, updated_at FROM bookings')).toEqual({ confirmed: 1, updated_at: '2026-12-01T00:00:00.000Z' });
  });

  it('delete removes the row on a model without soft deletes', async () => {
    const c = await Customer.create(db, { name: 'Ana' });
    expect(await c.delete()).toBe(true);
    expect(await Customer.find(db, 1)).toBeNull();
  });

  it('soft delete: hidden from queries and find, visible withTrashed/onlyTrashed, restorable', async () => {
    const a = await Booking.create(db, { party_size: 1 });
    await Booking.create(db, { party_size: 2 });
    expect(await a.delete()).toBe(true);
    expect(a.trashed()).toBe(true);
    expect(await db.first('SELECT deleted_at FROM bookings WHERE id = 1')).toEqual({ deleted_at: NOW.toISOString() });
    expect(await Booking.find(db, 1)).toBeNull();
    expect(await Booking.query(db).count()).toBe(1);
    expect(await Booking.query(db).withTrashed().count()).toBe(2);
    expect((await Booking.query(db).onlyTrashed().get()).map((r) => r['id'])).toEqual([1]);
    expect(await a.restore()).toBe(true);
    expect(a.trashed()).toBe(false);
    expect(await Booking.query(db).count()).toBe(2);
    expect(await a.forceDelete()).toBe(true);
    expect(await Booking.query(db).withTrashed().count()).toBe(1);
  });

  it('builder delete() on a soft-deleting model soft-deletes', async () => {
    await Booking.create(db, { party_size: 1 });
    expect(await Booking.query(db).where('party_size', 1).delete()).toBe(1);
    expect(await db.first('SELECT COUNT(*) AS n FROM bookings')).toEqual({ n: 1 });
    expect(await Booking.query(db).count()).toBe(0);
  });

  it('an instance built with new is detached until attach(db)', async () => {
    const c = new Customer({ id: 1, name: 'x', password_hash: null });
    await expect(c.delete()).rejects.toMatchObject({ messageKey: 'db.errors.model_detached' });
    await Customer.create(db, { name: 'x' });
    expect(await c.attach(db).delete()).toBe(true);
  });
});

describe('Model · relations', () => {
  it('belongsTo and hasMany with default keys', async () => {
    const ana = await Customer.create(db, { name: 'Ana' });
    const beto = await Customer.create(db, { name: 'Beto' });
    await Booking.create(db, { customer_id: ana.attributes.id, party_size: 2 });
    const r2 = await Booking.create(db, { customer_id: ana.attributes.id, party_size: 4 });
    await Booking.create(db, { customer_id: beto.attributes.id, party_size: 6 });
    await r2.delete();

    const owner = await r2.belongsTo(Customer);
    expect(owner).toBeInstanceOf(Customer);
    expect(owner?.attributes.name).toBe('Ana');

    const bookings = await ana.hasMany(Booking).orderBy('id').get();
    expect(bookings.map((r) => r.party_size)).toEqual([2]);
    expect(await ana.hasMany(Booking).withTrashed().count()).toBe(2);
  });

  it('explicit keys, and a null foreign key gives null', async () => {
    const ana = await Customer.create(db, { name: 'Ana' });
    const r = await Booking.create(db, { customer_id: ana.attributes.id });
    expect((await r.belongsTo(Customer, 'customer_id', 'id'))?.attributes.id).toBe(1);
    expect(await ana.hasMany(Booking, 'customer_id', 'id').count()).toBe(1);
    const orphan = await Booking.create(db, { customer_id: null });
    expect(await orphan.belongsTo(Customer)).toBeNull();
  });

  it('a hostile foreign key name is rejected', async () => {
    const ana = await Customer.create(db, { name: 'Ana' });
    expect(() => ana.hasMany(Booking, 'customer_id OR 1=1')).toThrow(AppError);
  });
});
