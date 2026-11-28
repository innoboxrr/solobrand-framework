import { AppError } from '@solobrand/core';
import type { Principal } from '@solobrand/http';
import type { Ability, Gate, Policy, PolicyCheck } from '../contracts.js';
import { principalHasScope } from '../tokens/middleware.js';

const GUEST = Symbol('solobrand.gate.guest');

/** A check that also runs for a null user (guests). Every other check denies a guest. */
export type GuestCheck<S = unknown> = (user: Principal | null, subject: S) => boolean | Promise<boolean>;

type MarkedCheck<S> = PolicyCheck<S> & { readonly [GUEST]?: GuestCheck<S> };

/**
 * Opt a check into guests: `define('posts.feed', guest(() => true))`.
 * Without it a null user is denied before any check runs.
 */
export function guest<S = unknown>(check: GuestCheck<S>): PolicyCheck<S> {
  const wrapped: PolicyCheck<S> = (user, subject) => check(user, subject);
  Object.defineProperty(wrapped, GUEST, { value: check });
  return wrapped;
}

/**
 * Runs before every policy, for a signed-in user that passed the scope
 * check. `true` allows, `false` denies, `undefined`/`null` defers to the policy.
 */
export type BeforeHook = (
  user: Principal,
  ability: Ability,
  subject: object | undefined,
) => boolean | null | undefined | Promise<boolean | null | undefined>;

/** What the gate reports when a check throws (the answer is still "denied"). */
export interface GateFailure {
  readonly ability: Ability;
  readonly subject: string | null;
  readonly userId: number | null;
  readonly error: unknown;
}

export interface GateOptions {
  /** Called when a policy or hook throws. Default: console.error (Workers logs). */
  readonly report?: (failure: GateFailure) => void;
  /** Ability → scope a token principal must carry. Keys: 'ability' or 'Subject.ability'. */
  readonly scopes?: Readonly<Record<string, string>>;
}

export interface AuthorizeOptions {
  readonly hide?: boolean;
}

const defaultReport = (failure: GateFailure): void => {
  console.error('[solobrand/auth] gate check threw; denied', {
    ability: failure.ability,
    subject: failure.subject,
    userId: failure.userId,
    error: failure.error instanceof Error ? failure.error.message : String(failure.error),
  });
};

function subjectName(subject: object | undefined): string | null {
  if (subject === undefined || subject === null) return null;
  const name: unknown = (subject as { __subject?: unknown }).__subject;
  return typeof name === 'string' && name !== '' ? name : null;
}

/**
 * Deny by default:
 * - an ability no `define` / policy lists is denied;
 * - a subject whose `__subject` has no policy is denied (never falls back to `define`);
 * - a null user is denied unless the check is wrapped in `guest()`;
 * - a token principal without an ability's required scope is denied, whatever the policy or a `before` hook says;
 * - a token principal is denied an ability that declares NO scope (AUD-28), unless it holds `*` or the
 *   check itself looks at the token's scopes (a policy written as `hasScope(user, 'posts:write')`);
 *   a `before` hook cannot admit it either. Sessions are untouched: they carry `*`;
 * - a check that throws is denied and reported.
 */
export class PolicyGate implements Gate {
  private readonly abilities = new Map<Ability, PolicyCheck>();
  private readonly policies = new Map<string, Policy<unknown>>();
  private readonly hooks: BeforeHook[] = [];
  private readonly requiredScopes = new Map<string, string>();
  private readonly report: (failure: GateFailure) => void;

  constructor(options: GateOptions = {}) {
    this.report = options.report ?? defaultReport;
    for (const [key, scope] of Object.entries(options.scopes ?? {})) this.requiredScopes.set(key, scope);
  }

  define(ability: Ability, check: PolicyCheck): void {
    this.abilities.set(ability, check);
  }

  policy<S>(subjectName: string, policy: Policy<S>): void {
    // Own enumerable keys only: an inherited `toString` is never an ability.
    const copy: Policy<unknown> = Object.create(null) as Policy<unknown>;
    for (const key of Object.keys(policy)) {
      const check = policy[key];
      if (typeof check === 'function') copy[key] = check as PolicyCheck<unknown>;
    }
    this.policies.set(subjectName, copy);
  }

  /** Opt-in hook, e.g. an admin override: `gate.before((u) => (admins.has(u.id) ? true : undefined))`. */
  before(hook: BeforeHook): () => void {
    this.hooks.push(hook);
    return () => {
      const i = this.hooks.indexOf(hook);
      if (i >= 0) this.hooks.splice(i, 1);
    };
  }

  /** A token must carry `scope` for this ability (optionally only for one subject). */
  requireScope(ability: Ability, scope: string, subject?: string): void {
    this.requiredScopes.set(subject === undefined ? ability : `${subject}.${ability}`, scope);
  }

  async allows(user: Principal | null, ability: Ability, subject?: object): Promise<boolean> {
    const name = subjectName(subject);
    const failure = (error: unknown): false => {
      try {
        this.report({ ability, subject: name, userId: user?.id ?? null, error });
      } catch {
        // A broken reporter never turns a denial into an allow.
      }
      return false;
    };

    const check = this.lookup(ability, name);
    if (check === undefined) return false;

    const scoped = user === null ? 'none' : this.scopeAllows(user, ability, name);
    if (scoped === 'denied') return false;

    if (user === null) {
      const guestCheck = (check as MarkedCheck<unknown>)[GUEST];
      if (guestCheck === undefined) return false;
      try {
        return (await guestCheck(null, subject)) === true;
      } catch (error) {
        return failure(error);
      }
    }

    try {
      if (scoped === 'undeclared') {
        // A token on an ability that declares no scope: only a check that reads the token's scopes may admit it.
        for (const hook of this.hooks) if ((await hook(user, ability, subject)) === false) return false;
        let read = false;
        const watched = new Proxy(user, {
          get(target, prop, receiver) {
            if (prop === 'scopes') read = true;
            return Reflect.get(target, prop, receiver) as unknown;
          },
        });
        return (await check(watched, subject)) === true && read;
      }
      for (const hook of this.hooks) {
        const verdict = await hook(user, ability, subject);
        if (verdict === true) return true;
        if (verdict === false) return false;
      }
      return (await check(user, subject)) === true;
    } catch (error) {
      return failure(error);
    }
  }

  denies(user: Principal | null, ability: Ability, subject?: object): Promise<boolean> {
    return this.allows(user, ability, subject).then((a) => !a);
  }

  async authorize(user: Principal | null, ability: Ability, subject?: object, options: AuthorizeOptions = {}): Promise<void> {
    if (await this.allows(user, ability, subject)) return;
    if (options.hide === true) throw new AppError('not_found');
    if (user === null) throw new AppError('unauthenticated');
    throw new AppError('forbidden');
  }

  private lookup(ability: Ability, name: string | null): PolicyCheck | undefined {
    if (name !== null) {
      const policy = this.policies.get(name);
      if (policy === undefined) return undefined;
      return Object.prototype.hasOwnProperty.call(policy, ability) ? policy[ability] : undefined;
    }
    return this.abilities.get(ability);
  }

  /**
   * `denied`: a declared scope is missing. `undeclared`: a token (without `*`) on
   * an ability that declares no scope — the policy must look at its scopes itself
   * (AUD-28). `ok`: every declared scope is held, or the principal holds `*`.
   */
  private scopeAllows(user: Principal, ability: Ability, name: string | null): 'ok' | 'denied' | 'undeclared' {
    const declared = [this.requiredScopes.get(ability), name === null ? undefined : this.requiredScopes.get(`${name}.${ability}`)].filter(
      (s): s is string => s !== undefined,
    );
    for (const scope of declared) if (!principalHasScope(user, scope)) return 'denied';
    const everything = user.scopes === '*' || user.scopes.includes('*');
    return declared.length === 0 && user.via === 'token' && !everything ? 'undeclared' : 'ok';
  }
}

export function createGate(options?: GateOptions): PolicyGate {
  return new PolicyGate(options);
}
