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
}

export interface ModelInfo {
  readonly name: string; // Reserva
  readonly spec: ModelSpec;
  readonly kebab: string; // reserva
  readonly camel: string; // reserva
  readonly table: string; // reservas
  readonly resource: string; // reservas (URL segment and route name)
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
}

export function localeOf(app: AppSpec): NamingLocale {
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

export function modelInfo(app: AppSpec, name: string, spec: ModelSpec): ModelInfo {
  const locale = localeOf(app);
  const owner = spec.policy?.owner ?? null;
  const fields = Object.entries(spec.fields).map(([f, s]) => parseField(name, f, s));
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
      table: isUser ? 'users' : tableName(rel, locale),
      hasModel: !isUser,
      relatedOwner: related?.policy?.owner ?? null,
      relatedSoftDeletes: related?.soft_deletes === true,
    };
  });

  const hasMany: Relation[] = (spec.has_many ?? []).map((rel) => {
    if (!app.models[rel]) throw new ModelSpecError(`models.${name}.has_many`, `unknown model "${rel}"`);
    return { name: pluralCamel(rel, locale), model: rel, foreignKey: foreignKey(name), table: tableName(rel, locale), hasModel: true };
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
    table: tableName(name, locale),
    resource: resourceName(name, locale),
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
    fillable: [...belongsTo.filter((b) => b.foreignKey !== owner).map((b) => b.foreignKey), ...fields.map((f) => f.name)],
    hidden: fields.filter((f) => f.hidden).map((f) => f.name),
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

/** `2026_01_01_100001_create_clientes`. Fixed date so output is byte-stable; the sequence follows migrationOrder. */
export const MIGRATION_DATE = '2026_01_01';

export function migrationName(app: AppSpec, modelName: string): string {
  const order = migrationOrder(app);
  const i = order.findIndex((m) => m.name === modelName);
  const m = order[i];
  if (!m) throw new ModelSpecError(`models.${modelName}`, 'unknown model');
  return `${MIGRATION_DATE}_${String(100001 + i)}_create_${m.table}`;
}
