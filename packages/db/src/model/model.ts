import { AppError } from '@solobrand/core';
import type { Cast, Database, Primitive, Row } from '../contracts.js';
import type { Builder } from '../query/builder.js';
import { CREATED_AT, DELETED_AT, UPDATED_AT, attachDb, dbOf, fill, instantiate, metaOf, now, type ModelMeta } from './meta.js';
import {
  belongsToKeys,
  belongsToManyQuery,
  builderFor,
  eagerLoad,
  publicBuilderFor,
  hasManyKeys,
  type BelongsToManyBuilder,
  type BelongsToManyOptions,
  type RelationDef,
} from './relations.js';

export { CREATED_AT, DELETED_AT, UPDATED_AT, configureModels, resetModelConfig, type ModelConfig } from './meta.js';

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

function serialize(value: unknown): unknown {
  if (value instanceof Model) return value.toJSON();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  return value;
}

/** Base model. Subclasses declare the statics; see `ModelStatics` in the contracts. */
export abstract class Model<A extends Row = Row> {
  static table = '';
  static primaryKey = 'id';
  static fillable: readonly string[] = [];
  static hidden: readonly string[] = [];
  static casts: Readonly<Record<string, Cast>> = {};
  static timestamps = true;
  static softDeletes = false;
  /**
   * Relations that `with()` / `load()` can eager-load by name:
   * `static override relations = { customer: belongsTo(() => Customer), tags: belongsToMany(() => Tag) }`.
   */
  static relations: Readonly<Record<string, RelationDef>> = {};

  constructor(readonly attributes: A) {}

  /**
   * A query over the model's table: casts applied to the rows, the soft-delete scope on
   * (`withTrashed()` / `onlyTrashed()` to lift it), `updated_at` touched on `update()`, `with()` for relations,
   * `ownedBy(column, id)` for the owner scope. Rows come back WITHOUT the `hidden` columns
   * (`withHidden()` keeps them, for internal code that never serialises the rows).
   */
  static query<T extends Row>(this: { table: string }, db: Database): Builder<T> {
    return publicBuilderFor<T>(metaOf(this), db);
  }

  /** Wraps rows returned by `Model.query(db)` (already cast) as instances bound to `db`. */
  static hydrate<M extends Model>(this: ModelClass<M>, db: Database, row: Row): M {
    return instantiate(this, row, db);
  }

  static hydrateMany<M extends Model>(this: ModelClass<M>, db: Database, rows: readonly Row[]): M[] {
    return rows.map((row) => instantiate(this, row, db));
  }

  static async find<M extends Model>(this: ModelClass<M>, db: Database, id: Primitive): Promise<M | null> {
    const meta = metaOf(this);
    const row = await builderFor(meta, db).where(meta.primaryKey, id).first();
    return row ? instantiate(this, row, db) : null;
  }

  /** Throws `AppError('not_found')`. */
  static async findOrFail<M extends Model>(this: ModelClass<M>, db: Database, id: Primitive): Promise<M> {
    const meta = metaOf(this);
    const row = await builderFor(meta, db).where(meta.primaryKey, id).first();
    if (!row) throw new AppError('not_found', 'db.errors.not_found');
    return instantiate(this, row, db);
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
      const at = now();
      values[CREATED_AT] = at;
      values[UPDATED_AT] = at;
    }
    const rowId = await builderFor(meta, db).insert(values);
    const given = values[meta.primaryKey];
    const key: Primitive = typeof given === 'string' || typeof given === 'number' ? given : rowId;
    const row = await builderFor(meta, db).withTrashed().where(meta.primaryKey, key).first();
    if (!row) throw new AppError('not_found', 'db.errors.not_found');
    return instantiate(this, row, db);
  }

  // ── Instance ─────────────────────────────────────────────────────────

  private get meta(): ModelMeta {
    return metaOf(this.constructor);
  }

  private get db(): Database {
    return dbOf(this);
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
    attachDb(this, db);
    return this;
  }

  private keyed(): Builder<Row> {
    const meta = this.meta;
    return builderFor<Row>(meta, this.db).withTrashed().where(meta.primaryKey, this.getKey());
  }

  /** Reloads the attributes from the database (loaded relations are dropped). */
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
    const at = now();
    const changes = await this.keyed().update({ [DELETED_AT]: at });
    this.attrs[DELETED_AT] = at;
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

  /** Eager-loads declared relations onto this instance (`await booking.load('customer', 'tags')`). */
  async load(...names: string[]): Promise<this> {
    const meta = this.meta;
    for (const name of names) {
      const head = name.split('.')[0];
      if (!head || !Object.hasOwn(meta.relations, head)) throw new AppError('internal', 'db.errors.unknown_relation');
    }
    if (names.length > 0) await eagerLoad(meta, this.db, [this.attrs], names);
    return this;
  }

  /** `booking.belongsTo(Customer)` → the owner, via `customer_id` → `customers.id` by default. */
  async belongsTo<R extends Model>(Related: ModelClass<R>, foreignKey?: string, ownerKey?: string): Promise<R | null> {
    const related = metaOf(Related);
    const keys = belongsToKeys(related, {
      ...(foreignKey !== undefined ? { foreignKey } : {}),
      ...(ownerKey !== undefined ? { ownerKey } : {}),
    });
    const value = this.attrs[keys.foreignKey];
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const db = this.db;
    const row = await builderFor(related, db).where(keys.ownerKey, value).first();
    return row ? instantiate(Related, row, db) : null;
  }

  /**
   * `customer.hasMany(Booking)` → a query over the children (`bookings.customer_id = customer.id` by
   * default), soft-delete scope included. Chain it and `Booking.hydrateMany(db, rows)` if you need instances.
   */
  hasMany<R extends Model>(Related: ModelClass<R>, foreignKey?: string, localKey?: string): Builder<AttributesOf<R>> {
    const keys = hasManyKeys(this.meta, {
      ...(foreignKey !== undefined ? { foreignKey } : {}),
      ...(localKey !== undefined ? { localKey } : {}),
    });
    const local = this.attrs[keys.localKey];
    if (typeof local !== 'string' && typeof local !== 'number') throw new AppError('internal', 'db.errors.model_without_key');
    // A scope, not a condition (AUD-01): `ana.hasMany(Note).orWhere(...)` can never reach bob's notes.
    return publicBuilderFor<AttributesOf<R>>(metaOf(Related), this.db).ownedBy(keys.foreignKey, local);
  }

  /**
   * `post.belongsToMany(Tag)` → a query over the related rows through the pivot (`post_tag` by default),
   * with `attach(ids)`, `detach(ids?)`, `sync(ids)` and `relatedIds()`.
   */
  belongsToMany<R extends Model>(Related: ModelClass<R>, options: BelongsToManyOptions = {}): BelongsToManyBuilder<AttributesOf<R>> {
    return belongsToManyQuery<AttributesOf<R>>(this.meta, this.attrs, Related as unknown as ModelClass<Model>, options, this.db);
  }

  /** The attributes minus `hidden`; dates as UTC ISO strings; loaded relations serialised by their own `toJSON`. */
  toJSON(): Record<string, unknown> {
    const hidden = this.meta.hidden;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(this.attrs)) {
      if (hidden.includes(key)) continue;
      out[key] = serialize(value);
    }
    return out;
  }
}
