/**
 * A plugin's routes are born signed-in (P24-249). The router a plugin's `routes` receives adds
 * `auth` to every route that would otherwise answer without a session:
 *
 *   - a route under `/api/public/…` or `/api/buyer/…` is left as written: the first is public by
 *     convention, the second answers to the buyer's own session (`buyer`, or the handler's
 *     `requireBuyer`), never to the team's;
 *   - a route inside a group whose middleware already signs in (`auth`, `auth:<guard>`, `buyer`)
 *     is left as written;
 *   - every other route gets `auth` (after the group's middleware, so an inactive plugin is still
 *     a 404, never a 401). A later `.middleware('auth')` on it is not added twice.
 *
 * A route that must be public elsewhere (a webhook a provider calls, a file at the site's root)
 * goes in the entry's `publicRoutes`, which is mounted as written: the exception is spelled out.
 */
import type { Action, GroupOptions, RouteDefinition, Router } from '@solobrand/http';

/** `prefix` + `path` as the router joins them (one slash between, none at the end). */
function joinPath(prefix: string, path: string): string {
  const joined = `/${prefix}/${path}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 && joined.endsWith('/') ? joined.slice(0, -1) : joined;
}

/** Paths a plugin route may sit under without `auth`. */
export const PLUGIN_OPEN_PREFIXES: readonly string[] = ['/api/public', '/api/buyer'];

/** Middleware that already means «signed in» (`auth`, `auth:session`, `auth:token`, `buyer`). */
export function signsIn(name: string): boolean {
  const base = name.split(':')[0];
  return base === 'auth' || base === 'buyer';
}

function open(path: string): boolean {
  return PLUGIN_OPEN_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

interface Scope {
  readonly prefix: string;
  readonly signedIn: boolean;
}

/** The route as the plugin sees it; `auth` already added, so asking for it again is a no-op. */
function withAuth(def: RouteDefinition): RouteDefinition {
  const wrapped: RouteDefinition = {
    name: (name) => (def.name(name), wrapped),
    middleware: (...names) => {
      const rest = names.filter((n) => n !== 'auth');
      if (rest.length > 0) def.middleware(...rest);
      return wrapped;
    },
    throttle: (limiter) => (def.throttle(limiter), wrapped),
    bodyLimit: (bytes) => (def.bodyLimit(bytes), wrapped),
  };
  return wrapped;
}

export function guardedRouter(router: Router, scope: Scope = { prefix: '', signedIn: false }): Router {
  const add =
    (method: 'get' | 'post' | 'put' | 'patch' | 'delete') =>
    (path: string, action: Action): RouteDefinition => {
      const def = router[method](path, action);
      if (scope.signedIn || open(joinPath(scope.prefix, path))) return def;
      def.middleware('auth');
      return withAuth(def);
    };
  return {
    get: add('get'),
    post: add('post'),
    put: add('put'),
    patch: add('patch'),
    delete: add('delete'),
    group(options: GroupOptions, routes: (router: Router) => void): void {
      const inner: Scope = { prefix: joinPath(scope.prefix, options.prefix ?? ''), signedIn: scope.signedIn || (options.middleware ?? []).some(signsIn) };
      router.group(options, (r) => routes(guardedRouter(r, inner)));
    },
    resource(name, actions): void {
      // Its paths are built by the router: guard the whole resource unless it is already signed in.
      if (scope.signedIn || open(joinPath(scope.prefix, name))) router.resource(name, actions);
      else router.group({ middleware: ['auth'] }, (r) => r.resource(name, actions));
    },
    url: (name, params) => router.url(name, params),
  };
}
