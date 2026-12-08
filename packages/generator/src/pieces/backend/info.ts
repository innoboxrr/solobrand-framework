/**
 * Everything the backend pieces need about one model, resolved once from the spec.
 */
import type { ActionName, AppSpec, ModelSpec } from '../../contracts.js';
import { parseField, type Field } from './fields.js';
import { camel, foreignKey, kebab, pluralCamel, resourceName, tableName, type NamingLocale } from './naming.js';

export const ALL_ACTIONS: readonly ActionName[] = ['index', 'show', 'store', 'update', 'destroy'];
export const ROW_ACTIONS: readonly ActionName[] = ['show', 'update', 'destroy'];

/** The auth users table (F3 owns it). `belongs_to: ["User"]` points here. */
export const USER_MODEL = 'User';

export interface Relation {
  readonly name: string; // method name
  readonly model: string; // related model
  readonly foreignKey: string;
  readonly table: string;
  /** False for `User`: there is no app model class for it. */
  readonly hasModel: boolean;
}

export interface BelongsTo extends Relation {
  /** The related model's owner column, when it has one: the FK must point at a row the user owns. */
  readonly relatedOwner: string | null;
  readonly relatedSoftDeletes: boolean;
  /** What deleting the parent does to this row (app.json `on_delete`; default restrict). */
  readonly onDelete: 'cascade' | 'restrict';
}

/** The CRM contact of the model's events: which field holds each part. */
export interface ContactFields {
  readonly name?: string;
  readonly email?: string;
  readonly phone?: string;
}

export interface ModelInfo {
  readonly name: string; // Booking
  readonly spec: ModelSpec;
  readonly kebab: string; // booking
  readonly camel: string; // booking
  readonly table: string; // bookings
  readonly resource: string; // bookings (URL segment and route name)
  readonly fields: readonly Field[];
  readonly belongsTo: readonly BelongsTo[];
  readonly hasMany: readonly Relation[];
  readonly actions: readonly ActionName[];
  readonly owner: string | null;
  readonly publicActions: readonly ActionName[];
  readonly scopes: Partial<Record<ActionName, string>>;
  readonly events: Partial<Record<ActionName, string>>;
  readonly softDeletes: boolean;
  readonly searchable: readonly string[];
  /** Mass-assignable columns: fields + belongs_to keys. Never the owner column. */
  readonly fillable: readonly string[];
  readonly hidden: readonly string[];
  /** Fields only the server writes (`readonly`): left out of fillable, the rules and the form. */
  readonly readonly: readonly string[];
  readonly contact: ContactFields | null;
}

export function localeOf(app: AppSpec): NamingLocale {
  if (app.naming === 'en') return 'en';
  return app.locales?.[0] === 'es' ? 'es' : 'en';
}

export function isPublic(m: ModelInfo, action: ActionName): boolean {
  return m.publicActions.includes(action);
}

/** True when the action is granted to someone (public, owner, or a scope). Otherwise it is denied by default. */
export function isGranted(m: ModelInfo, action: ActionName): boolean {
  return isPublic(m, action) || m.owner !== null || m.scopes[action] !== undefined;
}

/** Owner-scoped: the query filters by the owner column (owner declared and the action is not public). */
export function isOwned(m: ModelInfo, action: ActionName): boolean {
  return m.owner !== null && !isPublic(m, action);
}

export class ModelSpecError extends Error {
  constructor(path: string, reason: string) {
    super(`${path}: ${reason}`);
    this.name = 'ModelSpecError';
  }
}

// ── Names that reach code and paths (SEC-009) ─────────────────────────
// parseSpec is the documented gate, but the pieces are public: they refuse on their own any
// name that would be interpolated without matching these patterns.
export const MODEL_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;
export const COLUMN_NAME = /^[a-z][a-z0-9_]{0,63}$/;
export const EVENT_NAME = /^[a-z0-9]+(\.[a-z0-9_]+)+$/;
export const SCOPE_NAME = /^[a-z0-9_]+(:[a-z0-9_*]+)?$/;
export const ENUM_VALUE = /^[\p{L}\p{N}_.\- ]{1,64}$/u;
const RESERVED_COLUMNS = ['id', 'created_at', 'updated_at', 'deleted_at'];

function checkName(path: string, value: unknown, pattern: RegExp, what: string): void {
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new ModelSpecError(path, `${what} ${JSON.stringify(value)} must match ${String(pattern)}`);
  }
}

function checkAction(path: string, value: unknown): void {
  if (!ALL_ACTIONS.includes(value as ActionName)) throw new ModelSpecError(path, `unknown action ${JSON.stringify(value)}`);
}

/** Every name of the model that the pieces interpolate into code, SQL or file paths. */
export function assertSafeModel(app: AppSpec, name: string, spec: ModelSpec): void {
  const at = `models.${name}`;
  checkName('models', name, MODEL_NAME, 'model name');
  if (!Object.prototype.hasOwnProperty.call(app.models, name)) throw new ModelSpecError(at, 'not a model of this app');
  if (typeof spec !== 'object' || spec === null || typeof spec.fields !== 'object' || spec.fields === null) {
    throw new ModelSpecError(`${at}.fields`, 'must be an object');
  }
  for (const f of Object.keys(spec.fields)) {
    checkName(`${at}.fields`, f, COLUMN_NAME, 'field name');
    if (RESERVED_COLUMNS.includes(f)) throw new ModelSpecError(`${at}.fields.${f}`, 'is written by the framework; do not declare it');
  }
  for (const rel of [...(spec.belongs_to ?? []), ...(spec.has_many ?? [])]) checkName(`${at}.relations`, rel, MODEL_NAME, 'related model');
  for (const a of spec.actions ?? []) checkAction(`${at}.actions`, a);
  const policy = spec.policy ?? {};
  if (policy.owner !== undefined) checkName(`${at}.policy.owner`, policy.owner, COLUMN_NAME, 'owner column');
  for (const a of policy.public ?? []) checkAction(`${at}.policy.public`, a);
  for (const [a, scope] of Object.entries(policy.scopes ?? {})) {
    checkAction(`${at}.policy.scopes`, a);
    checkName(`${at}.policy.scopes.${a}`, scope, SCOPE_NAME, 'scope');
  }
  for (const [a, event] of Object.entries(spec.events ?? {})) {
    checkAction(`${at}.events`, a);
    checkName(`${at}.events.${a}`, event, EVENT_NAME, 'event');
  }
  for (const s of spec.searchable ?? []) checkName(`${at}.searchable`, s, COLUMN_NAME, 'searchable field');
  if (spec.plural !== undefined) checkName(`${at}.plural`, spec.plural, COLUMN_NAME, 'plural');
  for (const [parent, rule] of Object.entries(spec.on_delete ?? {})) {
    if (!(spec.belongs_to ?? []).includes(parent)) throw new ModelSpecError(`${at}.on_delete`, `${JSON.stringify(parent)} is not in belongs_to`);
    if (rule !== 'cascade' && rule !== 'restrict') throw new ModelSpecError(`${at}.on_delete.${parent}`, 'must be "cascade" or "restrict"');
  }
  for (const f of Object.values(spec.contact ?? {})) {
    if (typeof f !== 'string' || !Object.prototype.hasOwnProperty.call(spec.fields, f)) throw new ModelSpecError(`${at}.contact`, `unknown field ${JSON.stringify(f)}`);
  }
}

export function modelInfo(app: AppSpec, name: string, spec: ModelSpec): ModelInfo {
  assertSafeModel(app, name, spec);
  const locale = localeOf(app);
  const owner = spec.policy?.owner ?? null;
  const fields = Object.entries(spec.fields).map(([f, s]) => parseField(name, f, s));
  for (const f of fields) for (const v of f.values) checkName(`models.${name}.fields.${f.name}`, v, ENUM_VALUE, 'enum value');
  const fks = (spec.belongs_to ?? []).map((rel) => foreignKey(rel)).filter((fk) => fk !== owner);
  for (const f of fields) {
    if (fks.includes(f.name)) throw new ModelSpecError(`models.${name}.fields.${f.name}`, 'is the foreign key of a belongs_to; do not declare it');
  }
  if (owner !== null && fields.some((f) => f.name === owner)) {
    throw new ModelSpecError(`models.${name}.fields.${owner}`, 'the owner column is set from the session; do not declare it as a field');
  }

  const belongsTo: BelongsTo[] = (spec.belongs_to ?? []).map((rel) => {
    const isUser = rel === USER_MODEL;
    const related = app.models[rel];
    if (!isUser && !related) throw new ModelSpecError(`models.${name}.belongs_to`, `unknown model "${rel}"`);
    return {
      name: camel(rel),
      model: rel,
      foreignKey: foreignKey(rel),
      table: isUser ? 'users' : tableName(rel, locale, related?.plural),
      hasModel: !isUser,
      onDelete: spec.on_delete?.[rel] ?? 'restrict',
      relatedOwner: related?.policy?.owner ?? null,
      relatedSoftDeletes: related?.soft_deletes === true,
    };
  });

  const hasMany: Relation[] = (spec.has_many ?? []).map((rel) => {
    if (!app.models[rel]) throw new ModelSpecError(`models.${name}.has_many`, `unknown model "${rel}"`);
    const plural = app.models[rel]?.plural;
    return { name: pluralCamel(rel, locale, plural), model: rel, foreignKey: foreignKey(name), table: tableName(rel, locale, plural), hasModel: true };
  });

  const declared = spec.actions ?? ALL_ACTIONS;
  const actions = ALL_ACTIONS.filter((a) => declared.includes(a));

  const searchable = spec.searchable ?? [];
  for (const s of searchable) {
    if (!fields.some((f) => f.name === s)) throw new ModelSpecError(`models.${name}.searchable`, `unknown field "${s}"`);
  }

  return {
    name,
    spec,
    kebab: kebab(name),
    camel: camel(name),
    table: tableName(name, locale, spec.plural),
    resource: resourceName(name, locale, spec.plural),
    fields,
    belongsTo,
    hasMany,
    actions,
    owner,
    publicActions: spec.policy?.public ?? [],
    scopes: spec.policy?.scopes ?? {},
    events: spec.events ?? {},
    softDeletes: spec.soft_deletes === true,
    searchable,
    fillable: [...belongsTo.filter((b) => b.foreignKey !== owner).map((b) => b.foreignKey), ...fields.filter((f) => !f.readonly).map((f) => f.name)],
    hidden: fields.filter((f) => f.hidden).map((f) => f.name),
    readonly: fields.filter((f) => f.readonly).map((f) => f.name),
    contact: spec.contact !== undefined && Object.keys(spec.contact).length > 0 ? spec.contact : null,
  };
}

export function allModels(app: AppSpec): ModelInfo[] {
  return Object.entries(app.models).map(([n, s]) => modelInfo(app, n, s));
}

/** Models in an order where every belongs_to target comes first; ties keep spec order. */
export function migrationOrder(app: AppSpec): ModelInfo[] {
  const models = allModels(app);
  const byName = new Map(models.map((m) => [m.name, m]));
  const done = new Set<string>();
  const visiting = new Set<string>();
  const out: ModelInfo[] = [];
  const visit = (m: ModelInfo): void => {
    if (done.has(m.name)) return;
    if (visiting.has(m.name)) throw new ModelSpecError(`models.${m.name}.belongs_to`, 'circular belongs_to');
    visiting.add(m.name);
    for (const b of m.belongsTo) {
      const dep = byName.get(b.model);
      if (dep && dep.name !== m.name) visit(dep);
    }
    visiting.delete(m.name);
    done.add(m.name);
    out.push(m);
  };
  models.forEach(visit);
  return out;
}

/** `2026_01_01_100001_create_customers`. Fixed date so output is byte-stable; the sequence follows migrationOrder. */
export const MIGRATION_DATE = '2026_01_01';

export function migrationName(app: AppSpec, modelName: string): string {
  const order = migrationOrder(app);
  const i = order.findIndex((m) => m.name === modelName);
  const m = order[i];
  if (!m) throw new ModelSpecError(`models.${modelName}`, 'unknown model');
  return `${MIGRATION_DATE}_${String(100001 + i)}_create_${m.table}`;
}
