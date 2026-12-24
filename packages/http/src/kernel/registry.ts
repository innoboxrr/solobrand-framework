/**
 * KernelRegistry: what service providers contribute to the kernel (routes,
 * named middleware, `prefix:*` middleware factories, global middleware,
 * limiters). It lives in the app container; `createKernel` reads it once the
 * app has booted, so `authProvider` can mount `/auth` and `auth` / `scope:*`
 * without the app wiring them by hand.
 *
 *   register(app) {
 *     const k = kernelRegistry(app);
 *     k.routes((r) => r.group({ prefix: '/auth' }, authRoutes));
 *     k.middleware('auth', authMiddleware);
 *     k.middlewareFactory('scope', (scope) => scopeMiddleware(scope));   // 'scope:bookings.read'
 *     k.global('auth.cookies');
 *   }
 */
import { AppError, token, type Application, type Token } from '@solobrand/core';
import type { Middleware, RateLimit, Router } from '../contracts.js';

export type MiddlewareFactory = (argument: string) => Middleware;

export interface RoutesOptions {
  /**
   * These routes are optional to the app (a plugin's, P24-325): a middleware or limiter they name that
   * cannot be resolved is no boot error. The route that names it answers 404, never unguarded, and this
   * is told the names, once, before the first request is served. Without it, it is a boot error.
   */
  readonly unresolved?: (names: readonly string[]) => void;
}

export interface KernelRegistry {
  /** Runs after the app's own `routes`, on the same router (same duplicate checks). */
  routes(fn: (router: Router) => void, options?: RoutesOptions): void;
  /** A named middleware. A name already taken (here or in `KernelOptions.middleware`) is a boot error. */
  middleware(name: string, mw: Middleware): void;
  /** `middlewareFactory('scope', fn)` resolves `scope:<arg>` to `fn('<arg>')` (built once per name). */
  middlewareFactory(prefix: string, fn: MiddlewareFactory): void;
  /**
   * Adds a global middleware by name, after the app's `global` list. If the
   * app already lists that name, the app's position wins (it controls order).
   */
  global(name: string): void;
  /** A named limiter for `route.throttle(name)`. */
  limiter(name: string, limit: RateLimit): void;
}

export interface KernelContributions {
  readonly routes: readonly { readonly fn: (router: Router) => void; readonly unresolved: RoutesOptions['unresolved'] }[];
  readonly middleware: ReadonlyMap<string, Middleware>;
  readonly factories: ReadonlyMap<string, MiddlewareFactory>;
  readonly global: readonly string[];
  readonly limiters: ReadonlyMap<string, RateLimit>;
}

export const kernelRegistryToken: Token<KernelRegistry> = token<KernelRegistry>('http.kernelRegistry');

const NAME = /^[A-Za-z0-9_.-]+$/;

function checkName(kind: string, name: string): void {
  if (!NAME.test(name)) throw new AppError('internal', 'errors.kernel_name_invalid', { params: { kind, name } });
}

export class Registry implements KernelRegistry {
  private readonly routeFns: KernelContributions['routes'][number][] = [];
  private readonly named = new Map<string, Middleware>();
  private readonly factoryMap = new Map<string, MiddlewareFactory>();
  private readonly globals: string[] = [];
  private readonly limiterMap = new Map<string, RateLimit>();
  private sealed = false;

  routes(fn: (router: Router) => void, options: RoutesOptions = {}): void {
    this.open();
    if (typeof fn !== 'function') throw new AppError('internal', 'errors.kernel_routes_invalid');
    this.routeFns.push({ fn, unresolved: options.unresolved });
  }

  middleware(name: string, mw: Middleware): void {
    this.open();
    checkName('middleware', name);
    if (typeof mw !== 'function') throw new AppError('internal', 'errors.kernel_middleware_invalid', { params: { middleware: name } });
    if (this.named.has(name)) throw new AppError('internal', 'errors.middleware_duplicate', { params: { middleware: name } });
    this.named.set(name, mw);
  }

  middlewareFactory(prefix: string, fn: MiddlewareFactory): void {
    this.open();
    const clean = prefix.replace(/:\*?$/, '');
    checkName('factory', clean);
    if (typeof fn !== 'function') throw new AppError('internal', 'errors.kernel_middleware_invalid', { params: { middleware: `${clean}:*` } });
    if (this.factoryMap.has(clean)) throw new AppError('internal', 'errors.middleware_duplicate', { params: { middleware: `${clean}:*` } });
    this.factoryMap.set(clean, fn);
  }

  global(name: string): void {
    this.open();
    if (!this.globals.includes(name)) this.globals.push(name);
  }

  limiter(name: string, limit: RateLimit): void {
    this.open();
    checkName('limiter', name);
    if (this.limiterMap.has(name)) throw new AppError('internal', 'errors.limiter_duplicate', { params: { limiter: name } });
    this.limiterMap.set(name, limit);
  }

  /** Read by the kernel once; later registration is a mistake and throws. */
  seal(): KernelContributions {
    this.sealed = true;
    return { routes: [...this.routeFns], middleware: new Map(this.named), factories: new Map(this.factoryMap), global: [...this.globals], limiters: new Map(this.limiterMap) };
  }

  private open(): void {
    if (this.sealed) throw new AppError('internal', 'errors.kernel_registry_sealed');
  }
}

export function createKernelRegistry(): KernelRegistry {
  return new Registry();
}

/** The app's registry, created on first use (providers and the kernel share it). */
export function kernelRegistry(app: Application): KernelRegistry {
  if (!app.has(kernelRegistryToken)) app.instance(kernelRegistryToken, createKernelRegistry());
  return app.make(kernelRegistryToken);
}

/** What the kernel reads: the registry's contributions, or none when it is not ours / not bound. */
export function readContributions(app: Application): KernelContributions | null {
  if (!app.has(kernelRegistryToken)) return null;
  const registry = app.make(kernelRegistryToken);
  if (registry instanceof Registry) return registry.seal();
  throw new AppError('internal', 'errors.kernel_registry_foreign');
}
