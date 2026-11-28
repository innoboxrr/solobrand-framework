/**
 * Factories with sequences, Laravel style:
 *
 *   const users = defineFactory('users', (n) => ({ email: `user${n}@example.test`, name: `User ${n}` }));
 *   const one = await users.create(db, { name: 'Ana' });
 *   const three = await createMany(users.count(3), db);
 */
import type { Database, Primitive, Row } from '@solobrand/db';
import type { Factory } from './index.js';
import { identifier, toPrimitive } from './sql.js';

interface FactoryState<T extends Row> {
  readonly table: string;
  readonly definition: (seq: number) => T;
  /** Shared by every `count()` view of one factory: the sequence never repeats. */
  readonly sequence: { next: number };
}

const internals = new WeakMap<object, { state: FactoryState<Row>; times: number }>();

function insertRow(db: Database, table: string, row: Row): Promise<{ changes: number; lastRowId: number | null }> {
  const entries = Object.entries(row).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return db.execute(`INSERT INTO ${identifier(table)} DEFAULT VALUES`);
  const columns = entries.map(([column]) => identifier(column)).join(', ');
  const placeholders = entries.map(() => '?').join(', ');
  const params: Primitive[] = entries.map(([, value]) => toPrimitive(value));
  return db.execute(`INSERT INTO ${identifier(table)} (${columns}) VALUES (${placeholders})`, params);
}

function build<T extends Row>(state: FactoryState<T>, times: number): Factory<T> {
  const makeOne = (overrides?: Partial<T>): T => {
    const seq = state.sequence.next++;
    return { ...state.definition(seq), ...(overrides ?? {}) };
  };
  const createOne = async (db: Database, overrides?: Partial<T>): Promise<T & { id: number }> => {
    const row = makeOne(overrides);
    const result = await insertRow(db, state.table, row);
    const explicitId = (row as Record<string, unknown>)['id'];
    const id = typeof explicitId === 'number' ? explicitId : result.lastRowId;
    if (id === null) throw new Error(`@solobrand/testing: insert into ${state.table} returned no row id`);
    return { ...row, id };
  };
  const factory: Factory<T> = {
    make: (overrides) => {
      let last = makeOne(overrides);
      for (let i = 1; i < times; i++) last = makeOne(overrides);
      return last;
    },
    create: async (db, overrides) => {
      let last = await createOne(db, overrides);
      for (let i = 1; i < times; i++) last = await createOne(db, overrides);
      return last;
    },
    count: (n) => {
      if (!Number.isInteger(n) || n < 1) throw new Error('@solobrand/testing: count(n) needs an integer n ≥ 1');
      return build(state, n);
    },
  };
  internals.set(factory, { state: state as unknown as FactoryState<Row>, times });
  return factory;
}

export function defineFactoryImpl<T extends Row>(table: string, definition: (seq: number) => T): Factory<T> {
  identifier(table);
  return build({ table, definition, sequence: { next: 1 } }, 1);
}

function internalsOf(factory: object): { state: FactoryState<Row>; times: number } {
  const found = internals.get(factory);
  if (found === undefined) throw new Error('@solobrand/testing: not a factory from defineFactory()');
  return found;
}

/** Every row of `factory.count(n)` (without inserting). `make`/`create` alone return the last one. */
export function makeMany<T extends Row>(factory: Factory<T>, overrides?: Partial<T>): T[] {
  const { times } = internalsOf(factory);
  const single = factory.count(1);
  return Array.from({ length: times }, () => single.make(overrides));
}

/** Inserts `factory.count(n)` rows and returns all of them, in order, with their ids. */
export async function createMany<T extends Row>(factory: Factory<T>, db: Database, overrides?: Partial<T>): Promise<(T & { id: number })[]> {
  const { times } = internalsOf(factory);
  const single = factory.count(1);
  const rows: (T & { id: number })[] = [];
  for (let i = 0; i < times; i++) rows.push(await single.create(db, overrides));
  return rows;
}
