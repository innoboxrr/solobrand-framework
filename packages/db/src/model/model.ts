import { AppError, type Logger } from '@solobrand/core';
import type { Cast, Database, Primitive, Row } from '../contracts.js';
import { Builder } from '../query/builder.js';
import { decodeRow, encodeRow } from './casts.js';

// ── Configuration (the integrator wires the app's logger and clock) ────

export interface ModelConfig {
  /** Where dev-time reports go (mass-assignment drops). */
  readonly logger?: Logger | null;
  /** Report silently dropped attributes through `logger.warn`. Turn on in development only. */
  readonly dev?: boolean;
  /** Clock for timestamps and soft deletes. */
  readonly now?: () => Date;
}

let config: { logger: Logger | null; dev: boolean; now: () => Date } = { logger: null, dev: false, now: () => new Date() };

/** Sets the model layer's logger hook, dev flag and clock. Omitted keys keep their value. */
export function configureModels(next: ModelConfig): void {
  config = {
    logger: next.logger !== undefined ? next.logger : config.logger,
    dev: next.dev ?? config.dev,
    now: next.now ?? config.now,
  };
}

/** Back to defaults (no logger, not dev, the real clock). For tests. */
export function resetModelConfig(): void {
  config = { logger: null, dev: false, now: () => new Date() };
}

// ── Metadata ───────────────────────────────────────────────────────────

export const CREATED_AT = 'created_at';
export const UPDATED_AT = 'updated_at';
export const DELETED_AT = 'deleted_at';

interface ModelMeta {
  readonly name: string;
  readonly table: string;
  readonly primaryKey: string;
  readonly fillable: readonly string[];
  readonly hidden: readonly string[];
  readonly casts: Readonly<Record<string, Cast>>;
  readonly timestamps: boolean;
  readonly softDeletes: boolean;
}

function read<T>(source: Record<string, unknown>, key: string, ok: (v: unknown) => v is T, fallback: T): T {
  const v = source[key];
  return ok(v) ? v : fallback;
}
const isString = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isStrings = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every(isString);
const isCasts = (v: unknown): v is Readonly<Record<string, Cast>> => typeof v === 'object' && v !== null;

function metaOf(ctor: object): ModelMeta {
  const s = ctor as Record<string, unknown>;
  const table = read(s, 'table', isString, '');
  if (!table) throw new AppError('internal', 'db.errors.model_without_table');
  const timestamps = read(s, 'timestamps', isBool, true);
  const softDeletes = read(s, 'softDeletes', isBool, false);
  const casts: Record<string, Cast> = {};
  if (timestamps) {
    casts[CREATED_AT] = 'datetime';
    casts[UPDATED_AT] = 'datetime';
  }
  if (softDeletes) casts[DELETED_AT] = 'datetime';
  Object.assign(casts, read(s, 'casts', isCasts, {}));
  return {
    name: read(s, 'name', isString, table),
    table,
    primaryKey: read(s, 'primaryKey', isString, 'id'),
    fillable: read(s, 'fillable', isStrings, []),
    hidden: read(s, 'hidden', isStrings, []),
    casts,
    timestamps,
    softDeletes,
  };
}

function builderFor<T extends Row>(meta: ModelMeta, db: Database): Builder<T> {
  return new Builder<T>(db, meta.table, {
    softDeleteColumn: meta.softDeletes ? DELETED_AT : null,
    touchColumn: meta.timestamps ? UPDATED_AT : null,
    decode: (row) => decodeRow(meta.casts, row) as T,
    encode: (values) => encodeRow(meta.casts, values),
    now: () => config.now(),
  });
}

/** Keeps only `fillable` keys; the rest are dropped, and reported in dev. */
function fill(meta: ModelMeta, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (meta.fillable.includes(key)) kept[key] = value;
    else dropped.push(key);
  }
  if (dropped.length > 0 && config.dev && config.logger) {
    config.logger.warn('db.mass_assignment.discarded', { model: meta.name, table: meta.table, attributes: dropped });
  }
  return kept;
}

function snake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

// ── Types ──────────────────────────────────────────────────────────────

/** The attributes type of a model instance. */
export type AttributesOf<M> = M extends Model<infer A> ? A : Row;

/** A concrete model class (what `this` is inside the statics). */
export type ModelClass<M extends Model> = (new (attributes: never) => M) & {
  readonly name: string;
  readonly table: string;
  readonly primaryKey: string;
  readonly fillable: readonly string[];
  readonly hidden: readonly string[];
  readonly casts: Readonly<Record<string, Cast>>;
  readonly timestamps: boolean;
  readonly softDeletes: boolean;
};

const attached = new WeakMap<object, Database>();

/** Base model. Subclasses declare the statics; see `ModelStatics` in the contracts. */
export abstract class Model<A extends Row = Row> {
  static table = '';
  static primaryKey = 'id';
  static fillable: readonly string[] = [];
  static hidden: readonly string[] = [];
  static casts: Readonly<Record<string, Cast>> = {};
  static timestamps = true;
  static softDeletes = false;

  constructor(readonly attributes: A) {}

  /**
   * A query over the model's table: casts applied to the rows, the soft-delete scope on
   * (`withTrashed()` / `onlyTrashed()` to lift it), `updated_at` touched on `update()`.
   */
  static query<T extends Row>(this: { table: string }, db: Database): Builder<T> {
    return builderFor<T>(metaOf(this), db);
  }

  /** Wraps rows returned by `Model.query(db)` (already cast) as instances bound to `db`. */
  static hydrate<M extends Model>(this: ModelClass<M>, db: Database, row: Row): M {
    const instance = new this({ ...row } as never);
    attached.set(instance, db);
    return instance;
  }

  static hydrateMany<M extends Model>(this: ModelClass<M>, db: Database, rows: readonly Row[]): M[] {
    return rows.map((row) => {
      const instance = new this({ ...row } as never);
      attached.set(instance, db);
      return instance;
    });
  }

  static async find<M extends Model>(this: ModelClass<M>, db: Database, id: Primitive): Promise<M | null> {
    const meta = metaOf(this);
    const row = await builderFor(meta, db).where(meta.primaryKey, id).first();
    if (!row) return null;
    const instance = new this({ ...row } as never);
    attached.set(instance, db);
    return instance;
  }

  /** Throws `AppError('not_found')`. */
  static async findOrFail<M extends Model>(this: ModelClass<M>, db: Database, id: Primitive): Promise<M> {
    const meta = metaOf(this);
    const row = await builderFor(meta, db).where(meta.primaryKey, id).first();
    if (!row) throw new AppError('not_found', 'db.errors.not_found');
    const instance = new this({ ...row } as never);
    attached.set(instance, db);
    return instance;
  }

  /**
   * Inserts honouring `fillable` (anything else is dropped — never written — and reported in dev),
   * stamps `created_at`/`updated_at` in UTC ISO, and returns the stored row as an instance.
   */
  static async create<M extends Model>(
    this: ModelClass<M>,
    db: Database,
    input: Partial<AttributesOf<M>> | Readonly<Record<string, unknown>>,
  ): Promise<M> {
    const meta = metaOf(this);
    const values = fill(meta, input as Readonly<Record<string, unknown>>);
    if (meta.timestamps) {
      const now = config.now();
      values[CREATED_AT] = now;
      values[UPDATED_AT] = now;
    }
    const rowId = await builderFor(meta, db).insert(values);
    const given = values[meta.primaryKey];
    const key: Primitive = typeof given === 'string' || typeof given === 'number' ? given : rowId;
    const row = await builderFor(meta, db).withTrashed().where(meta.primaryKey, key).first();
    if (!row) throw new AppError('not_found', 'db.errors.not_found');
    const instance = new this({ ...row } as never);
    attached.set(instance, db);
    return instance;
  }

  // ── Instance ─────────────────────────────────────────────────────────

  private get meta(): ModelMeta {
    return metaOf(this.constructor);
  }

  private get db(): Database {
    const db = attached.get(this);
    if (!db) throw new AppError('internal', 'db.errors.model_detached');
    return db;
  }

  private get attrs(): Record<string, unknown> {
    return this.attributes as Record<string, unknown>;
  }

  /** The primary key value. */
  getKey(): Primitive {
    const key = this.attrs[this.meta.primaryKey];
    if (typeof key !== 'string' && typeof key !== 'number') throw new AppError('internal', 'db.errors.model_without_key');
    return key;
  }

  /** Binds an instance built with `new` to a database. */
  attach(db: Database): this {
    attached.set(this, db);
    return this;
  }

  private keyed(): Builder<Row> {
    const meta = this.meta;
    return builderFor<Row>(meta, this.db).withTrashed().where(meta.primaryKey, this.getKey());
  }

  /** Reloads the attributes from the database. */
  async refresh(): Promise<this> {
    const row = await this.keyed().first();
    if (!row) throw new AppError('not_found', 'db.errors.not_found');
    for (const k of Object.keys(this.attrs)) delete this.attrs[k];
    Object.assign(this.attrs, row);
    return this;
  }

  /** Updates honouring `fillable`, touches `updated_at`, then reloads. */
  async update(input: Partial<A> | Readonly<Record<string, unknown>>): Promise<this> {
    const values = fill(this.meta, input as Readonly<Record<string, unknown>>);
    if (Object.keys(values).length === 0) return this;
    await this.keyed().update(values);
    return this.refresh();
  }

  /** Soft-deletes when the model says so (stamps `deleted_at`), otherwise removes the row. */
  async delete(): Promise<boolean> {
    if (!this.meta.softDeletes) return this.forceDelete();
    const now = config.now();
    const changes = await this.keyed().update({ [DELETED_AT]: now });
    this.attrs[DELETED_AT] = now;
    return changes > 0;
  }

  /** Removes the row for real, even on a soft-deleting model. */
  async forceDelete(): Promise<boolean> {
    const changes = await this.keyed().forceDelete();
    return changes > 0;
  }

  async restore(): Promise<boolean> {
    if (!this.meta.softDeletes) return false;
    const changes = await this.keyed().restore();
    this.attrs[DELETED_AT] = null;
    return changes > 0;
  }

  trashed(): boolean {
    return this.meta.softDeletes && this.attrs[DELETED_AT] !== null && this.attrs[DELETED_AT] !== undefined;
  }

  /** `reserva.belongsTo(Cliente)` → the owner, via `cliente_id` → `clientes.id` by default. */
  async belongsTo<R extends Model>(Related: ModelClass<R>, foreignKey?: string, ownerKey?: string): Promise<R | null> {
    const related = metaOf(Related);
    const fk = foreignKey ?? `${snake(Related.name)}_id`;
    const value = this.attrs[fk];
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const db = this.db;
    const row = await builderFor(related, db).where(ownerKey ?? related.primaryKey, value).first();
    if (!row) return null;
    const instance = new Related({ ...row } as never);
    attached.set(instance, db);
    return instance;
  }

  /**
   * `cliente.hasMany(Reserva)` → a query over the children (`reservas.cliente_id = cliente.id` by
   * default), soft-delete scope included. Chain it and `Reserva.hydrateMany(db, rows)` if you need instances.
   */
  hasMany<R extends Model>(Related: ModelClass<R>, foreignKey?: string, localKey?: string): Builder<AttributesOf<R>> {
    const fk = foreignKey ?? `${snake(this.constructor.name)}_id`;
    const local = this.attrs[localKey ?? this.meta.primaryKey];
    if (typeof local !== 'string' && typeof local !== 'number') throw new AppError('internal', 'db.errors.model_without_key');
    return builderFor<AttributesOf<R>>(metaOf(Related), this.db).where(fk, local);
  }

  /** The attributes minus `hidden`; dates as UTC ISO strings. */
  toJSON(): Record<string, unknown> {
    const hidden = this.meta.hidden;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this.attrs)) {
      if (hidden.includes(key)) continue;
      out[key] = value instanceof Date ? value.toISOString() : value;
    }
    return out;
  }
}
