import type { Container, Factory, Token } from './contracts.js';
import { internalError, tokenName } from './errors.js';

type Binding =
  | { readonly kind: 'bind'; readonly factory: Factory<unknown> }
  | { readonly kind: 'singleton'; readonly factory: Factory<unknown> }
  | { readonly kind: 'instance'; readonly value: unknown };

/**
 * The service container.
 *
 * - `bind`: a new value on every `make()`; the factory receives the container
 *   that `make()` was called on (so a child scope sees its own bindings).
 * - `singleton`: one value per container that OWNS the binding. A singleton
 *   bound on the parent is shared by every scope; one bound on a scope lives
 *   and dies with that scope.
 * - `instance`: an already-built value.
 * - `scope()`: a child that falls back to the parent; bindings added to the
 *   child never leak to the parent.
 */
export class ServiceContainer implements Container {
  private readonly bindings = new Map<symbol, Binding>();
  private readonly singletons = new Map<symbol, unknown>();
  /** Tokens being resolved right now on this resolution chain (cycle guard). */
  private readonly resolving: symbol[] = [];

  constructor(private readonly parent?: ServiceContainer) {}

  bind<T>(t: Token<T>, factory: Factory<T>): void {
    this.set(t, { kind: 'bind', factory });
  }

  singleton<T>(t: Token<T>, factory: Factory<T>): void {
    this.set(t, { kind: 'singleton', factory });
  }

  instance<T>(t: Token<T>, value: T): void {
    this.set(t, { kind: 'instance', value });
  }

  has(t: Token<unknown>): boolean {
    return this.bindings.has(t) || (this.parent?.has(t) ?? false);
  }

  make<T>(t: Token<T>): T {
    return this.resolve(t, this) as T;
  }

  scope(): Container {
    return new ServiceContainer(this);
  }

  private set(t: Token<unknown>, binding: Binding): void {
    // Re-binding replaces the previous one, including a cached singleton.
    this.singletons.delete(t);
    this.bindings.set(t, binding);
  }

  private resolve(t: Token<unknown>, caller: ServiceContainer): unknown {
    const binding = this.bindings.get(t);
    if (!binding) {
      if (this.parent) return this.parent.resolve(t, caller);
      throw internalError(
        'errors.container.unbound',
        { token: tokenName(t) },
        `Nothing is bound in the container for token "${tokenName(t)}".`,
      );
    }
    if (binding.kind === 'instance') return binding.value;
    if (binding.kind === 'singleton') {
      if (this.singletons.has(t)) return this.singletons.get(t);
      const value = this.build(t, binding.factory, this);
      this.singletons.set(t, value);
      return value;
    }
    return this.build(t, binding.factory, caller);
  }

  private build(t: Token<unknown>, factory: Factory<unknown>, on: ServiceContainer): unknown {
    const chain = on.chain();
    if (chain.includes(t)) {
      const path = [...chain.slice(chain.indexOf(t)), t].map(tokenName).join(' -> ');
      throw internalError(
        'errors.container.circular',
        { token: tokenName(t), path },
        `Circular dependency while resolving "${tokenName(t)}": ${path}.`,
      );
    }
    on.resolving.push(t);
    try {
      return factory(on);
    } finally {
      on.resolving.pop();
    }
  }

  /** Tokens in resolution on this container and its ancestors. */
  private chain(): symbol[] {
    return [...(this.parent?.chain() ?? []), ...this.resolving];
  }
}

export function createContainer(): Container {
  return new ServiceContainer();
}
