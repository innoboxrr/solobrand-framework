/**
 * The router: collects routes while `routes(router)` runs, then freezes.
 * Groups stack prefix, middleware and name prefix; resources expand to the
 * five REST routes; named routes build URLs.
 */
import { AppError } from '@solobrand/core';
import type { Action, GroupOptions, Method, RegisteredRoute, RouteDefinition, Router } from '../contracts.js';
import { MAX_ROUTE_BODY } from '../context/context.js';
import { buildPath, compareSpecificity, compilePath, joinPath, matchPath, normalizePath, type CompiledPath } from './path.js';

/** One step of a route's own chain: a named middleware or a named limiter. */
export type RouteStep = { readonly kind: 'middleware'; readonly name: string } | { readonly kind: 'throttle'; readonly limiter: string };

export interface Route {
  readonly method: Exclude<Method, 'HEAD' | 'OPTIONS'>;
  readonly path: CompiledPath;
  readonly action: Action;
  readonly name: string | null;
  /** Group steps first (outer to inner), then the route's own, in call order. */
  readonly steps: readonly RouteStep[];
  readonly order: number;
  /** `.bodyLimit()`: this route's body cap, or null for the kernel's. */
  readonly maxBody: number | null;
}

export type RouteMatch =
  | { readonly kind: 'found'; readonly route: Route; readonly params: Readonly<Record<string, string>>; readonly allowed: readonly Method[] }
  | { readonly kind: 'method_not_allowed'; readonly allowed: readonly Method[] }
  | { readonly kind: 'not_found' };

interface Scope {
  readonly prefix: string;
  readonly steps: readonly RouteStep[];
  readonly namePrefix: string;
}

interface MutableRoute {
  method: Route['method'];
  path: CompiledPath;
  action: Action;
  name: string | null;
  groupSteps: readonly RouteStep[];
  ownSteps: RouteStep[];
  namePrefix: string;
  order: number;
  maxBody: number | null;
}

const METHOD_ORDER: readonly Method[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

export class RouterImpl implements Router {
  private readonly registered: MutableRoute[] = [];
  private readonly named = new Map<string, MutableRoute>();
  private readonly scopes: Scope[] = [{ prefix: '', steps: [], namePrefix: '' }];
  private frozen: Route[] | null = null;

  get(path: string, action: Action): RouteDefinition {
    return this.add('GET', path, action);
  }
  post(path: string, action: Action): RouteDefinition {
    return this.add('POST', path, action);
  }
  put(path: string, action: Action): RouteDefinition {
    return this.add('PUT', path, action);
  }
  patch(path: string, action: Action): RouteDefinition {
    return this.add('PATCH', path, action);
  }
  delete(path: string, action: Action): RouteDefinition {
    return this.add('DELETE', path, action);
  }

  group(options: GroupOptions, routes: (router: Router) => void): void {
    this.assertOpen();
    const parent = this.scope();
    this.scopes.push({
      prefix: joinPath(parent.prefix, options.prefix ?? ''),
      steps: [...parent.steps, ...(options.middleware ?? []).map((name): RouteStep => ({ kind: 'middleware', name }))],
      namePrefix: parent.namePrefix + (options.name ?? ''),
    });
    try {
      routes(this);
    } finally {
      this.scopes.pop();
    }
  }

  resource(name: string, actions: Partial<Record<'index' | 'show' | 'store' | 'update' | 'destroy', Action>>): void {
    const base = `/${name}`;
    const item = `${base}/:id`;
    if (actions.index) this.get(base, actions.index).name(`${name}.index`);
    if (actions.store) this.post(base, actions.store).name(`${name}.store`);
    if (actions.show) this.get(item, actions.show).name(`${name}.show`);
    if (actions.update) {
      this.put(item, actions.update).name(`${name}.update`);
      this.patch(item, actions.update);
    }
    if (actions.destroy) this.delete(item, actions.destroy).name(`${name}.destroy`);
  }

  /**
   * Every route registered so far, in registration order (CONTRACT-CHANGES A3): what the action
   * lock checks at run time (M7). `action` is the adapter's mark (`handler.action`), or null.
   */
  routes(): readonly RegisteredRoute[] {
    return this.registered.map((r) => {
      const mark = (r.action as { readonly action?: unknown }).action;
      return {
        method: r.method,
        path: r.path.pattern,
        name: r.name,
        middleware: [...r.groupSteps, ...r.ownSteps].flatMap((s) => (s.kind === 'middleware' ? [s.name] : [])),
        handler: r.action,
        action: typeof mark === 'string' ? mark : null,
      };
    });
  }

  url(name: string, params: Readonly<Record<string, string | number>> = {}): string {
    const route = this.named.get(name);
    if (!route) throw new AppError('internal', 'errors.route_unknown', { params: { route: name } });
    return buildPath(route.path, name, params);
  }

  /** Ends registration: sorts by specificity. Further registration throws. */
  freeze(): readonly Route[] {
    if (this.frozen) return this.frozen;
    const sorted = [...this.registered].sort((a, b) => compareSpecificity(a.path.specificity, b.path.specificity) || a.order - b.order);
    this.frozen = sorted.map((r) => ({
      method: r.method,
      path: r.path,
      action: r.action,
      name: r.name,
      steps: [...r.groupSteps, ...r.ownSteps],
      order: r.order,
      maxBody: r.maxBody,
    }));
    return this.frozen;
  }

  match(method: Method, pathname: string): RouteMatch {
    const routes = this.freeze();
    const path = normalizePath(pathname);
    const lookup = method === 'HEAD' ? 'GET' : method;
    const allowed = new Set<Method>();
    let found: { route: Route; params: Record<string, string> } | null = null;
    for (const route of routes) {
      const params = matchPath(route.path, path);
      if (!params) continue;
      allowed.add(route.method);
      if (route.method === 'GET') allowed.add('HEAD');
      if (!found && route.method === lookup) found = { route, params };
    }
    if (allowed.size === 0) return { kind: 'not_found' };
    allowed.add('OPTIONS');
    const list = METHOD_ORDER.filter((m) => allowed.has(m));
    if (found) return { kind: 'found', route: found.route, params: found.params, allowed: list };
    return { kind: 'method_not_allowed', allowed: list };
  }

  private scope(): Scope {
    return this.scopes[this.scopes.length - 1] as Scope;
  }

  private assertOpen(): void {
    if (this.frozen) throw new AppError('internal', 'errors.router_frozen');
  }

  private add(method: Route['method'], path: string, action: Action): RouteDefinition {
    this.assertOpen();
    if (typeof action !== 'function') throw new AppError('internal', 'errors.route_action_invalid', { params: { path } });
    const scope = this.scope();
    const compiled = compilePath(joinPath(scope.prefix, path));
    if (this.registered.some((r) => r.method === method && r.path.pattern === compiled.pattern)) {
      throw new AppError('internal', 'errors.route_duplicate', { params: { method, path: compiled.pattern } });
    }
    const route: MutableRoute = {
      method,
      path: compiled,
      action,
      name: null,
      groupSteps: scope.steps,
      ownSteps: [],
      namePrefix: scope.namePrefix,
      order: this.registered.length,
      maxBody: null,
    };
    this.registered.push(route);
    const definition: RouteDefinition = {
      name: (name) => {
        this.assertOpen();
        const full = route.namePrefix + name;
        const existing = this.named.get(full);
        if (existing && existing !== route) throw new AppError('internal', 'errors.route_name_duplicate', { params: { route: full } });
        if (route.name) this.named.delete(route.name);
        route.name = full;
        this.named.set(full, route);
        return definition;
      },
      middleware: (...names) => {
        this.assertOpen();
        for (const name of names) route.ownSteps.push({ kind: 'middleware', name });
        return definition;
      },
      throttle: (limiter) => {
        this.assertOpen();
        route.ownSteps.push({ kind: 'throttle', limiter });
        return definition;
      },
      bodyLimit: (bytes) => {
        this.assertOpen();
        if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_ROUTE_BODY) {
          throw new AppError('internal', 'errors.route_body_limit_invalid', { params: { path: compiled.pattern, max: MAX_ROUTE_BODY } });
        }
        route.maxBody = bytes;
        return definition;
      },
    };
    return definition;
  }
}

export function createRouter(): RouterImpl {
  return new RouterImpl();
}
