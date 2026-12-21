/**
 * The ids of the CRUD actions (M5), from names alone: the spec checks (which run before any model
 * is trusted) and the pieces compute them the same way.
 */
import type { ActionName, AppSpec } from '../../contracts.js';
import { snake, tableName, type NamingLocale } from './naming.js';

const VERB: Readonly<Record<ActionName, string>> = { index: 'list', show: 'show', store: 'create', update: 'update', destroy: 'delete' };
const ALL: readonly ActionName[] = ['index', 'show', 'store', 'update', 'destroy'];

export function namingLocaleOf(app: Pick<AppSpec, 'naming' | 'locales'>): NamingLocale {
  if (app.naming === 'en') return 'en';
  return app.locales?.[0] === 'es' ? 'es' : 'en';
}

/** `bookings.create_booking`: the module is the model's table, the noun its singular (the table for `list`). */
export function crudActionIdOf(table: string, model: string, action: ActionName): string {
  return `${table}.${VERB[action]}_${action === 'index' ? table : snake(model)}`;
}

/** Every CRUD action id of the app, by model. */
export function crudActionIds(app: AppSpec): Map<string, { model: string; action: ActionName }> {
  const out = new Map<string, { model: string; action: ActionName }>();
  const locale = namingLocaleOf(app);
  for (const [model, spec] of Object.entries(app.models)) {
    const table = tableName(model, locale, spec.plural);
    for (const action of spec.actions ?? ALL) out.set(crudActionIdOf(table, model, action), { model, action });
  }
  return out;
}
