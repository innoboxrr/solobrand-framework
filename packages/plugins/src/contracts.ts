/**
 * Contracts: how a plugin talks to another plugin, or to the app, without knowing its inside.
 *
 * A contract is a name, a version and a TypeScript shape. Whoever defines it (the plugin that
 * consumes it, usually: `solobrand.payments` defines `payments.gateway`) exports it from its public
 * entry; a provider implements it and says so in `plugin.json` (`provides`) and in its app entry
 * (`provides: [provide(contract, impl)]`); a consumer declares `consumes` and asks the registry:
 *
 *   const gateways = await ctx.container.make(contractsToken).implementations(gatewayContract);
 *
 * Only ACTIVE plugins answer (the app's own provisions always do), and only those whose version
 * shares the major of the version the consumer was written against. Versions follow semver: a new
 * major is a new shape.
 */
import { AppError, token, type Token } from '@solobrand/core';
import { CONTRACT_NAME } from './manifest.js';
import { isVersion, parseVersion } from './semver.js';

/** A contract the code passes around; `T` is the shape its implementations have. */
export interface Contract<T> {
  readonly name: string;
  readonly version: string;
  /** Type only: never set. */
  readonly __shape?: T;
}

/** `defineContract<PaymentGateway>('payments.gateway', '1.0.0')`. */
export function defineContract<T>(name: string, version: string): Contract<T> {
  if (!CONTRACT_NAME.test(name) || !isVersion(version)) throw new AppError('internal', 'plugins.errors.bad_contract', { params: { name, version } });
  return { name, version };
}

/** One implementation a plugin (or the app) hands over. */
export interface Provision {
  readonly contract: string;
  readonly version: string;
  readonly impl: unknown;
}

export function provide<T>(contract: Contract<T>, impl: T): Provision {
  return { contract: contract.name, version: contract.version, impl };
}

export interface Implementation<T> {
  /** The plugin that provides it; `app` for the app's own. */
  readonly by: string;
  readonly version: string;
  readonly impl: T;
}

export interface ContractRegistry {
  /** Every active implementation of the contract, in plugin order (the app's first). */
  implementations<T>(contract: Contract<T>): Promise<readonly Implementation<T>[]>;
  /** The one from `by`, if it is active and compatible. */
  implementation<T>(contract: Contract<T>, by: string): Promise<Implementation<T> | null>;
}

export const contractsToken: Token<ContractRegistry> = token<ContractRegistry>('plugins.contracts');

const major = (v: string): number => parseVersion(v)?.major ?? -1;

/**
 * The registry over every provision, filtered by `isActive` (the app's own: always). A provision
 * whose major differs from the asked contract's is someone else's shape and is never returned.
 */
export function createContractRegistry(provisions: readonly { readonly by: string; readonly provision: Provision }[], isActive: (id: string) => Promise<boolean>): ContractRegistry {
  const all = async <T>(contract: Contract<T>): Promise<Implementation<T>[]> => {
    const out: Implementation<T>[] = [];
    for (const { by, provision } of provisions) {
      if (provision.contract !== contract.name || major(provision.version) !== major(contract.version)) continue;
      if (by !== 'app' && !(await isActive(by))) continue;
      out.push({ by, version: provision.version, impl: provision.impl as T });
    }
    return out;
  };
  return {
    implementations: all,
    async implementation(contract, by) {
      return (await all(contract)).find((i) => i.by === by) ?? null;
    },
  };
}
