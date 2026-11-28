import type { Principal } from '@solobrand/http';
import type { Ability, Policy, PolicyCheck } from '../contracts.js';

/** Row abilities the owner gets by default (generator names + Laravel names). */
export const OWNER_ABILITIES: readonly Ability[] = ['show', 'view', 'update', 'destroy', 'delete'];

export interface OwnerPolicyOptions<S> {
  /** Abilities granted to the owner. Default: OWNER_ABILITIES. */
  readonly abilities?: readonly Ability[];
  /** Extra checks merged in (e.g. `index`, `store`); they override owner entries of the same name. */
  readonly extra?: Policy<S>;
}

/** True only when the row has the column and it equals the user's id (number or numeric string). */
export function isOwner(user: Principal, row: unknown, column: string): boolean {
  if (row === null || typeof row !== 'object') return false;
  if (!Object.prototype.hasOwnProperty.call(row, column)) return false;
  const value: unknown = (row as Record<string, unknown>)[column];
  if (typeof value === 'number') return Number.isSafeInteger(value) && value === user.id;
  if (typeof value === 'string') return /^[0-9]+$/.test(value) && Number(value) === user.id;
  return false;
}

/**
 * The owner sees, updates and deletes; anyone else is denied. Pair with
 * `authorize(..., { hide: true })` (the generator does) so others get 404.
 */
export function ownerPolicy<S extends object = Record<string, unknown>>(column: string, options: OwnerPolicyOptions<S> = {}): Policy<S> {
  const owns: PolicyCheck<S> = (user, row) => isOwner(user, row, column);
  const policy: Policy<S> = {};
  for (const ability of options.abilities ?? OWNER_ABILITIES) policy[ability] = owns;
  return { ...policy, ...(options.extra ?? {}) };
}
