import { AppError, type Logger } from '@solobrand/core';
import type { Cast, Database, Row } from '../contracts.js';
import { CASTS, unknownCast } from './casts.js';
import type { Model, ModelClass } from './model.js';
import type { RelationDef } from './relations.js';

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

export function now(): Date {
  return config.now();
}

// ── Metadata ───────────────────────────────────────────────────────────

export const CREATED_AT = 'created_at';
export const UPDATED_AT = 'updated_at';
export const DELETED_AT = 'deleted_at';

export interface ModelMeta {
  readonly name: string;
  readonly table: string;
  readonly primaryKey: string;
  readonly fillable: readonly string[];
  readonly hidden: readonly string[];
  readonly casts: Readonly<Record<string, Cast>>;
  readonly timestamps: boolean;
  readonly softDeletes: boolean;
  readonly relations: Readonly<Record<string, RelationDef>>;
}

function read<T>(source: Record<string, unknown>, key: string, ok: (v: unknown) => v is T, fallback: T): T {
  const v = source[key];
  return ok(v) ? v : fallback;
}
const isString = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isStrings = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every(isString);
const isRecord = <T>(v: unknown): v is Readonly<Record<string, T>> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function metaOf(ctor: object): ModelMeta {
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
  // Validated here, once per model use: an unknown cast throws instead of storing NULL (AUD-04).
  for (const [column, cast] of Object.entries(read(s, 'casts', isRecord<unknown>, {}))) {
    if (typeof cast !== 'string' || !CASTS.has(cast)) throw unknownCast(column, cast);
    casts[column] = cast as Cast;
  }
  return {
    name: read(s, 'name', isString, table),
    table,
    primaryKey: read(s, 'primaryKey', isString, 'id'),
    fillable: read(s, 'fillable', isStrings, []),
    hidden: read(s, 'hidden', isStrings, []),
    casts,
    timestamps,
    softDeletes,
    relations: read(s, 'relations', isRecord<RelationDef>, {}),
  };
}

/** Keeps only `fillable` keys; the rest are dropped, and reported in dev. */
export function fill(meta: ModelMeta, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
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

export function snake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

// ── Instances bound to a database ──────────────────────────────────────

const attached = new WeakMap<object, Database>();

export function attachDb(instance: object, db: Database): void {
  attached.set(instance, db);
}

export function dbOf(instance: object): Database {
  const db = attached.get(instance);
  if (!db) throw new AppError('internal', 'db.errors.model_detached');
  return db;
}

/** A row (already cast) as an instance of `ctor`, bound to `db`. */
export function instantiate<M extends Model>(ctor: ModelClass<M>, row: Row, db: Database): M {
  const instance = new ctor({ ...row } as never);
  attached.set(instance, db);
  return instance;
}
