/**
 * `defineAction`: the only way to register an action, generated or by hand (`// @a-mano`). It
 * demands the whole declaration — there is no action without a contract.
 */
import type { ActionHandler, ActionSpec, RegisteredAction } from './contracts.js';
import { declarationProblems, declare } from './declaration.js';

export interface DefineActionOptions {
  /** The plugin that declares it (`solobrand.store.orders`), or none for the app's own. */
  readonly plugin?: string;
}

/** Throws at boot when the declaration has problems: a broken contract never reaches a request. */
export function defineAction<C = unknown, R = unknown>(id: string, spec: ActionSpec, handler: ActionHandler<C, R>, options: DefineActionOptions = {}): RegisteredAction<C> {
  const problems = declarationProblems(id, spec);
  if (problems.length > 0) {
    throw new Error(`@solobrand/actions: "${id}" is not a valid action: ${problems.map((p) => `${p.path} (${p.key})`).join('; ')}`);
  }
  if (spec.record !== undefined && handler.load === undefined) throw new Error(`@solobrand/actions: "${id}" declares a record and needs load()`);
  if (spec.public_credits !== undefined && options.plugin === undefined) throw new Error(`@solobrand/actions: "${id}" declares public_credits, which only a plugin's action may`);
  if ((spec.public_credits !== undefined) !== (handler.paid !== undefined)) throw new Error(`@solobrand/actions: "${id}": public_credits and paid() go together`);
  return Object.freeze({ declaration: declare(id, spec, options.plugin ?? null), handler: handler as ActionHandler<C, unknown> });
}
