import { AppError } from '@solobrand/core';
import type { Database, Primitive, Row } from '../contracts.js';
import { Builder, encodeValue, type BuilderOptions } from '../query/builder.js';
import { quoteIdentifier } from '../query/identifiers.js';
import { decodeRow, encodeRow } from './casts.js';
import { DELETED_AT, UPDATED_AT, instantiate, metaOf, now, snake, type ModelMeta } from './meta.js';
import type { Model, ModelClass } from './model.js';

/** D1 allows 100 bound parameters per statement: keys for `IN (...)` go in chunks below that. */
export const IN_CHUNK = 90;

// ── Declarations (`static relations = { ... }`) ────────────────────────

/** A model class given lazily (`() => Customer`), so two models can point at each other. */
export type RelatedModel = () => ModelClass<Model>;

export interface BelongsToOptions {
  /** Column on this model. Default: `<related class in snake_case>_id`. */
  readonly foreignKey?: string;
  /** Column on the related model. Default: its primary key. */
  readonly ownerKey?: string;
}

export interface HasManyOptions {
  /** Column on the related model. Default: `<this class in snake_case>_id`. */
  readonly foreignKey?: string;
  /** Column on this model. Default: its primary key. */
  readonly localKey?: string;
}

export interface BelongsToManyOptions {
  /** Pivot table. Default: both class names in snake_case, sorted, joined by `_` (`post_tag`). */
  readonly table?: string;
  /** Pivot column pointing at this model. Default: `<this class>_id`. */
  readonly foreignPivotKey?: string;
  /** Pivot column pointing at the related model. Default: `<related class>_id`. */
  readonly relatedPivotKey?: string;
  /** Column on this model. Default: its primary key. */
  readonly parentKey?: string;
  /** Column on the related model. Default: its primary key. */
  readonly relatedKey?: string;
}

export type RelationDef =
  | ({ readonly kind: 'belongsTo'; readonly related: RelatedModel } & BelongsToOptions)
  | ({ readonly kind: 'hasMany'; readonly related: RelatedModel } & HasManyOptions)
  | ({ readonly kind: 'belongsToMany'; readonly related: RelatedModel } & BelongsToManyOptions);

export function belongsTo<R extends Model>(related: () => ModelClass<R>, options: BelongsToOptions = {}): RelationDef {
  return { kind: 'belongsTo', related: related as RelatedModel, ...options };
}

export function hasMany<R extends Model>(related: () => ModelClass<R>, options: HasManyOptions = {}): RelationDef {
  return { kind: 'hasMany', related: related as RelatedModel, ...options };
}

export function belongsToMany<R extends Model>(related: () => ModelClass<R>, options: BelongsToManyOptions = {}): RelationDef {
  return { kind: 'belongsToMany', related: related as RelatedModel, ...options };
}

// ── Keys ───────────────────────────────────────────────────────────────

export function belongsToKeys(related: ModelMeta, o: BelongsToOptions): { foreignKey: string; ownerKey: string } {
  return { foreignKey: o.foreignKey ?? `${snake(related.name)}_id`, ownerKey: o.ownerKey ?? related.primaryKey };
}

export function hasManyKeys(parent: ModelMeta, o: HasManyOptions): { foreignKey: string; localKey: string } {
  return { foreignKey: o.foreignKey ?? `${snake(parent.name)}_id`, localKey: o.localKey ?? parent.primaryKey };
}

export interface PivotKeys {
  readonly table: string;
  readonly foreignPivotKey: string;
  readonly relatedPivotKey: string;
  readonly parentKey: string;
  readonly relatedKey: string;
}

export function pivotKeys(parent: ModelMeta, related: ModelMeta, o: BelongsToManyOptions): PivotKeys {
  const p = snake(parent.name);
  const r = snake(related.name);
  return {
    table: o.table ?? [p, r].sort().join('_'),
    foreignPivotKey: o.foreignPivotKey ?? `${p}_id`,
    relatedPivotKey: o.relatedPivotKey ?? `${r}_id`,
    parentKey: o.parentKey ?? parent.primaryKey,
    relatedKey: o.relatedKey ?? related.primaryKey,
  };
}

// ── Builders ───────────────────────────────────────────────────────────

function modelOptions<T extends Row>(meta: ModelMeta, db: Database, stripHidden: boolean): BuilderOptions<T> {
  return {
    hidden: stripHidden ? meta.hidden : [],
    softDeleteColumn: meta.softDeletes ? DELETED_AT : null,
    touchColumn: meta.timestamps ? UPDATED_AT : null,
    decode: (row) => decodeRow(meta.casts, row) as T,
    encode: (values) => encodeRow(meta.casts, values),
    now,
    eager: {
      has: (name) => Object.hasOwn(meta.relations, name),
      load: (rows, names) => eagerLoad(meta, db, rows, names),
    },
  };
}

/**
 * The internal model builder: casts, soft-delete scope, `updated_at` touch and `with()`, hidden columns
 * KEPT — its rows only ever become instances (whose `toJSON` hides them).
 */
export function builderFor<T extends Row>(meta: ModelMeta, db: Database): Builder<T> {
  return new Builder<T>(db, meta.table, modelOptions<T>(meta, db, false));
}

/** The builder handed to app code (`Model.query`, relations): rows come back WITHOUT `hidden` columns. */
export function publicBuilderFor<T extends Row>(meta: ModelMeta, db: Database): Builder<T> {
  return new Builder<T>(db, meta.table, modelOptions<T>(meta, db, true));
}

function isKey(v: unknown): v is string | number {
  return typeof v === 'string' || typeof v === 'number';
}

/** Lookup key: SQLite may hand back 1 for a column another table stores as '1'. */
const k = (v: string | number): string => String(v);

function uniqueKeys(values: Iterable<unknown>): (string | number)[] {
  const seen = new Map<string, string | number>();
  for (const v of values) if (isKey(v) && !seen.has(k(v))) seen.set(k(v), v);
  return [...seen.values()];
}

function chunks<V>(list: readonly V[], size = IN_CHUNK): V[][] {
  const out: V[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Related rows whose `column` is one of `keys`, chunked, with nested eager loads; as instances. */
async function fetchIn(
  Related: ModelClass<Model>,
  meta: ModelMeta,
  db: Database,
  column: string,
  keys: readonly (string | number)[],
  nested: readonly string[],
): Promise<{ row: Record<string, unknown>; model: Model }[]> {
  const out: { row: Record<string, unknown>; model: Model }[] = [];
  for (const chunk of chunks(keys)) {
    const rows = await builderFor<Row>(meta, db).with(...nested).where(column, 'in', chunk).orderBy(meta.primaryKey).get();
    for (const row of rows) out.push({ row, model: instantiate(Related, row, db) });
  }
  return out;
}

function relationOf(meta: ModelMeta, name: string): RelationDef {
  const def = Object.hasOwn(meta.relations, name) ? meta.relations[name] : undefined;
  if (!def || typeof def.related !== 'function') throw new AppError('internal', 'db.errors.unknown_relation');
  return def;
}

/**
 * Loads `names` (dotted for nesting) into each row as `row[name]`: the related instance (or null)
 * for belongsTo, an array of instances for hasMany / belongsToMany. One query per relation level
 * per chunk of keys — never one per row.
 */
export async function eagerLoad(parent: ModelMeta, db: Database, rows: Record<string, unknown>[], names: readonly string[]): Promise<void> {
  const tree = new Map<string, string[]>();
  for (const name of names) {
    const [head, ...rest] = name.split('.');
    if (!head) throw new AppError('internal', 'db.errors.unknown_relation');
    const nested = tree.get(head) ?? [];
    if (rest.length > 0) nested.push(rest.join('.'));
    tree.set(head, nested);
  }

  for (const [name, nested] of tree) {
    const def = relationOf(parent, name);
    const Related = def.related();
    const related = metaOf(Related);

    if (def.kind === 'belongsTo') {
      const { foreignKey, ownerKey } = belongsToKeys(related, def);
      const found = await fetchIn(Related, related, db, ownerKey, uniqueKeys(rows.map((r) => r[foreignKey])), nested);
      const byKey = new Map<string, Model>();
      for (const f of found) if (isKey(f.row[ownerKey])) byKey.set(k(f.row[ownerKey] as string | number), f.model);
      for (const row of rows) {
        const fk = row[foreignKey];
        row[name] = isKey(fk) ? (byKey.get(k(fk)) ?? null) : null;
      }
    } else if (def.kind === 'hasMany') {
      const { foreignKey, localKey } = hasManyKeys(parent, def);
      const found = await fetchIn(Related, related, db, foreignKey, uniqueKeys(rows.map((r) => r[localKey])), nested);
      const byKey = new Map<string, Model[]>();
      for (const f of found) {
        const fk = f.row[foreignKey];
        if (!isKey(fk)) continue;
        const list = byKey.get(k(fk)) ?? [];
        list.push(f.model);
        byKey.set(k(fk), list);
      }
      for (const row of rows) {
        const local = row[localKey];
        row[name] = isKey(local) ? (byKey.get(k(local)) ?? []) : [];
      }
    } else {
      const keys = pivotKeys(parent, related, def);
      const parentKeys = uniqueKeys(rows.map((r) => r[keys.parentKey]));
      const links: { parent: string; related: string | number }[] = [];
      for (const chunk of chunks(parentKeys)) {
        const pivots = await new Builder<Row>(db, keys.table)
          .select(keys.foreignPivotKey, keys.relatedPivotKey)
          .where(keys.foreignPivotKey, 'in', chunk)
          .get();
        for (const p of pivots) {
          const fp = p[keys.foreignPivotKey];
          const rp = p[keys.relatedPivotKey];
          if (isKey(fp) && isKey(rp)) links.push({ parent: k(fp), related: rp });
        }
      }
      const found = await fetchIn(Related, related, db, keys.relatedKey, uniqueKeys(links.map((l) => l.related)), nested);
      const byKey = new Map<string, Model>();
      for (const f of found) if (isKey(f.row[keys.relatedKey])) byKey.set(k(f.row[keys.relatedKey] as string | number), f.model);
      const byParent = new Map<string, Model[]>();
      for (const link of links) {
        const model = byKey.get(k(link.related));
        if (!model) continue; // soft-deleted or missing related row
        const list = byParent.get(link.parent) ?? [];
        list.push(model);
        byParent.set(link.parent, list);
      }
      for (const row of rows) {
        const pk = row[keys.parentKey];
        row[name] = isKey(pk) ? (byParent.get(k(pk)) ?? []) : [];
      }
    }
  }
}

// ── belongsToMany query + pivot writes ─────────────────────────────────

function normalizeIds(ids: Primitive | readonly Primitive[]): (string | number)[] {
  const list = Array.isArray(ids) ? (ids as readonly Primitive[]) : [ids as Primitive];
  const out: (string | number)[] = [];
  for (const id of list) {
    const v = encodeValue(id);
    if (!isKey(v)) throw new AppError('internal', 'db.errors.invalid_value');
    out.push(v);
  }
  return uniqueKeys(out);
}

/**
 * The related rows of a many-to-many relation (`related.id IN (SELECT tag_id FROM post_tag WHERE post_id = ?)`),
 * plus `attach` / `detach` / `sync` on the pivot table. Pivot writes go in one D1 batch (all or nothing).
 */
export class BelongsToManyBuilder<T extends Row = Row> extends Builder<T> {
  private readonly pivotTable: string;
  private readonly fpk: string;
  private readonly rpk: string;

  constructor(
    private readonly database: Database,
    related: ModelMeta,
    private readonly keys: PivotKeys,
    private readonly parentValue: string | number,
  ) {
    super(database, related.table, modelOptions<T>(related, database, true));
    this.pivotTable = quoteIdentifier(keys.table);
    this.fpk = quoteIdentifier(keys.foreignPivotKey);
    this.rpk = quoteIdentifier(keys.relatedPivotKey);
    // A scope, not a condition (AUD-01): an orWhere on the relation cannot reach other parents' rows.
    this.whereInQuery(keys.relatedKey, this.pivot().select(keys.relatedPivotKey), { scope: true });
  }

  private pivot(): Builder<Row> {
    return new Builder<Row>(this.database, this.keys.table).where(this.keys.foreignPivotKey, this.parentValue);
  }

  /** Related keys currently linked to the parent. */
  async relatedIds(): Promise<(string | number)[]> {
    const rows = await this.pivot().select(this.keys.relatedPivotKey).get();
    return uniqueKeys(rows.map((r) => r[this.keys.relatedPivotKey]));
  }

  private insertSql(): string {
    return `INSERT INTO ${this.pivotTable} (${this.fpk}, ${this.rpk}) VALUES (?, ?)`;
  }

  private deleteStatements(ids: readonly (string | number)[]): { sql: string; params: Primitive[] }[] {
    return chunks(ids).map((chunk) => ({
      sql: `DELETE FROM ${this.pivotTable} WHERE ${this.fpk} = ? AND ${this.rpk} IN (${chunk.map(() => '?').join(', ')})`,
      params: [this.parentValue, ...chunk],
    }));
  }

  /** Links the ids not linked yet (no duplicates). Returns how many were added. */
  async attach(ids: Primitive | readonly Primitive[]): Promise<number> {
    const wanted = normalizeIds(ids);
    const current = new Set((await this.relatedIds()).map(k));
    const missing = wanted.filter((id) => !current.has(k(id)));
    await this.database.batch(missing.map((id) => ({ sql: this.insertSql(), params: [this.parentValue, id] })));
    return missing.length;
  }

  /** Unlinks the given ids, or every link of the parent when called without ids. Returns how many went. */
  async detach(ids?: Primitive | readonly Primitive[]): Promise<number> {
    if (ids === undefined) return this.pivot().forceDelete();
    const current = new Set((await this.relatedIds()).map(k));
    const gone = normalizeIds(ids).filter((id) => current.has(k(id)));
    await this.database.batch(this.deleteStatements(gone));
    return gone.length;
  }

  /** Leaves exactly `ids` linked, in one batch. */
  async sync(ids: readonly Primitive[]): Promise<{ attached: (string | number)[]; detached: (string | number)[] }> {
    const wanted = normalizeIds(ids);
    const current = await this.relatedIds();
    const wantedSet = new Set(wanted.map(k));
    const currentSet = new Set(current.map(k));
    const attached = wanted.filter((id) => !currentSet.has(k(id)));
    const detached = current.filter((id) => !wantedSet.has(k(id)));
    await this.database.batch([
      ...this.deleteStatements(detached),
      ...attached.map((id) => ({ sql: this.insertSql(), params: [this.parentValue, id] as Primitive[] })),
    ]);
    return { attached, detached };
  }
}

export function belongsToManyQuery<T extends Row>(
  parent: ModelMeta,
  parentAttrs: Readonly<Record<string, unknown>>,
  Related: ModelClass<Model>,
  options: BelongsToManyOptions,
  db: Database,
): BelongsToManyBuilder<T> {
  const related = metaOf(Related);
  const keys = pivotKeys(parent, related, options);
  const value = parentAttrs[keys.parentKey];
  if (!isKey(value)) throw new AppError('internal', 'db.errors.model_without_key');
  return new BelongsToManyBuilder<T>(db, related, keys, value);
}
