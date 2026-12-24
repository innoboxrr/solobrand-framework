/**
 * What a plugin's routes run besides their handler (P24-325): it brings its own rate limits, and
 * never asks an app for middleware the app may not have.
 *
 *   plugin.json   "limits": { "cart": [{ "max": 120, "perSeconds": 60 }, { "max": 2000, "perSeconds": 3600 }] }
 *   its routes    router.group({ prefix: '/api/public/cart', middleware: ['limit:cart'] }, …)
 *   its actions   "middleware": ["limit:cart"]
 *
 * `limit:<name>` is always that plugin's own: `mountPluginRoutes` names it after the plugin, so it
 * never meets the app's middleware, another plugin's limit, or a name that signs someone in. It
 * counts per signed-in user, else per IP, in the app's database.
 *
 * Anything else a plugin's route names must come from the framework or from the app it is installed in
 * (`missingMiddleware`, for `sb generate` and `sb verify --plugins`). At run time a plugin that still
 * lacks one does not start, and only that plugin (provider.ts).
 */
import { AppError } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import { D1RateLimitStore, rateLimit, type D1Like, type D1StatementLike, type Middleware, type RateLimitStore, type RouteDefinition, type Router } from '@solobrand/http';
import type { ManifestIssue, PluginManifest } from './manifest.js';
import { satisfies } from './semver.js';

/** One window: at most `max` requests every `perSeconds`. */
export interface PluginLimit {
  readonly max: number;
  readonly perSeconds: number;
}

/** The last release whose plugin.json does not know `limits` (it refuses the whole manifest). */
const LAST_WITHOUT_LIMITS = '0.2.17';

export function pluginLimitProblems(m: { readonly id: string; readonly framework: string; readonly limits: Readonly<Record<string, unknown>> }): ManifestIssue[] {
  if (Object.keys(m.limits).length === 0 || !satisfies(LAST_WITHOUT_LIMITS, m.framework)) return [];
  return [{ path: 'framework', key: 'plugins.manifest.limits_framework', params: { id: m.id, range: m.framework, version: LAST_WITHOUT_LIMITS } }];
}

// ── at run time ──────────────────────────────────────────────────────────

const PREFIX = 'limit:';
/** `plugin-limit:<plugin id>/<name>`, what `limit:<name>` becomes on that plugin's routes. */
export const PLUGIN_LIMIT_FACTORY = 'plugin-limit';

const owned = (id: string, names: readonly string[]): string[] => names.map((n) => (n.startsWith(PREFIX) ? `${PLUGIN_LIMIT_FACTORY}:${id}/${n.slice(PREFIX.length)}` : n));

/** The router a plugin registers on: its `limit:<name>` are its own. */
export function limitedRouter(router: Router, id: string): Router {
  const route = (def: RouteDefinition): RouteDefinition => {
    const wrapped: RouteDefinition = {
      name: (name) => (def.name(name), wrapped),
      middleware: (...names) => (def.middleware(...owned(id, names)), wrapped),
      throttle: (limiter) => (def.throttle(limiter), wrapped),
      bodyLimit: (bytes) => (def.bodyLimit(bytes), wrapped),
    };
    return wrapped;
  };
  return {
    get: (path, action) => route(router.get(path, action)),
    post: (path, action) => route(router.post(path, action)),
    put: (path, action) => route(router.put(path, action)),
    patch: (path, action) => route(router.patch(path, action)),
    delete: (path, action) => route(router.delete(path, action)),
    group: (options, routes) => router.group(options.middleware === undefined ? options : { ...options, middleware: owned(id, options.middleware) }, (r) => routes(limitedRouter(r, id))),
    resource: (name, actions) => router.resource(name, actions),
    url: (name, params) => router.url(name, params),
  };
}

/**
 * The middleware and limiters that `register` puts on its routes and only an app can have: what is neither
 * the framework's nor a plugin's own limit. For the cron of a composition that carries no kernel to ask.
 */
export function appMiddlewareOf(register: (router: Router) => void): string[] {
  const names = new Set<string>();
  const middleware = (list: readonly string[]): void => {
    for (const n of list) if (!FRAMEWORK_NAMES.has(n) && ![...FRAMEWORK_PREFIXES, `${PLUGIN_LIMIT_FACTORY}:`].some((p) => n.startsWith(p))) names.add(n);
  };
  const def: RouteDefinition = {
    name: () => def,
    middleware: (...list) => (middleware(list), def),
    throttle: (limiter) => (names.add(limiter), def),
    bodyLimit: () => def,
  };
  const recorder: Router = {
    get: () => def,
    post: () => def,
    put: () => def,
    patch: () => def,
    delete: () => def,
    group: (options, routes) => (middleware(options.middleware ?? []), routes(recorder)),
    resource: () => undefined,
    url: () => '',
  };
  register(recorder);
  return [...names];
}

/** The app's database, as the limiters' stores of @solobrand/http take it. */
export function d1Of(database: () => Database): D1Like {
  const statement = (sql: string, params: readonly unknown[]): D1StatementLike => ({
    bind: (...values) => statement(sql, values),
    first: <T>() => database().first(sql, params as never) as Promise<T | null>,
    run: () => database().execute(sql, params as never),
  });
  return { prepare: (sql) => statement(sql, []) };
}

/** The limiter's counters in the app's database; the table is made the first time it is missing. */
function countersIn(database: () => Database): RateLimitStore {
  const store = new D1RateLimitStore(d1Of(database));
  return {
    async hit(key, windowSeconds, nowMs) {
      try {
        return await store.hit(key, windowSeconds, nowMs);
      } catch {
        // An app whose migrations never made sb_rate_limits. Any other failure happens again below, and is refused.
        await store.ensureTable();
        return store.hit(key, windowSeconds, nowMs);
      }
    },
  };
}

/** Builds `plugin-limit:<id>/<name>`; one the plugin does not declare is unknown middleware. */
export function pluginLimitFactory(plugins: readonly PluginManifest[], database: () => Database): (argument: string) => Middleware {
  const store = countersIn(database);
  return (argument) => {
    const at = argument.indexOf('/');
    const id = argument.slice(0, at);
    const name = argument.slice(at + 1);
    const limits = plugins.find((m) => m.id === id)?.limits;
    const limit = limits !== undefined && Object.hasOwn(limits, name) ? limits[name] : undefined;
    if (limit === undefined) throw new AppError('internal', 'errors.middleware_unknown', { params: { middleware: `${PREFIX}${name}` } });
    return rateLimit(limit, store, { name: `plugin:${argument}` });
  };
}

// ── before it ships (sb generate, sb verify --plugins) ───────────────────

/** Code without its comments (a string that holds `//` stays whole). */
function withoutComments(code: string): string {
  return code.replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (whole, text: string | undefined) => text ?? whole.replace(/[^\n]/g, ' '));
}

export interface MiddlewareUse {
  readonly kind: 'middleware' | 'limiter';
  /** Null: not written as text, so nobody can tell before it runs. */
  readonly name: string | null;
  readonly line: number;
}

/** The middleware and limiters a plugin's server code names on its routes. */
export function middlewareUses(source: string): MiddlewareUse[] {
  const code = withoutComments(source);
  const out: MiddlewareUse[] = [];
  for (const m of code.matchAll(/\bmiddleware\s*:\s*\[([^\]]*)\]|\.\s*(middleware|throttle)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    const kind = m[2] === 'throttle' ? 'limiter' : 'middleware';
    const line = code.slice(0, m.index).split('\n').length;
    const list = m[1] ?? m[3] ?? '';
    const rest = list.replace(/'([^'\n]*)'|"([^"\n]*)"|`([^`$]*)`/g, (_w, a?: string, b?: string, c?: string) => {
      out.push({ kind, name: a ?? b ?? c ?? '', line });
      return '';
    });
    if (/[^\s,]/.test(rest)) out.push({ kind, name: null, line });
  }
  return out;
}

const FRAMEWORK_NAMES = new Set(['auth', 'verified', 'guest', 'auth.cookies', 'auth.csrf']);
const FRAMEWORK_PREFIXES = ['auth:', 'scope:', 'plugin:'];
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether the app has a middleware (or limiter) of that name, from its server code: a key of an object
 * (`'public-form': rateLimit(…)`), or a registration (`k.middleware('x', …)`), in a file that deals in
 * them. It reads text, so when in doubt it says yes: at run time the plugin still would not start.
 */
function appHas(kind: MiddlewareUse['kind'], name: string, appCode: readonly string[]): boolean {
  if (kind === 'middleware' && name === 'buyer') return appCode.some((c) => /\bbuyersProvider\s*\(/.test(c));
  const n = escape(name);
  const key = new RegExp(`(?:['"]${n}['"]|(?<![\\w$'".-])${n})\\s*\\]?\\s*:|(?:[{,]\\s*)${n}\\s*[,}]`);
  const prefix = name.includes(':') ? escape(name.slice(0, name.indexOf(':'))) : null;
  const registered = new RegExp(`\\.(?:middleware|limiter)\\(\\s*['"]${n}['"]\\s*,${prefix === null ? '' : `|middlewareFactory\\(\\s*['"]${prefix}(?::\\*?)?['"]`}`);
  return appCode.some((c) => /[mM]iddleware|limiters/.test(c) && (key.test(c) || registered.test(c)));
}

export interface PluginCode {
  readonly path: string;
  readonly source: string;
}

/**
 * What a plugin's routes and actions ask for and would not find in this app. `code`: its `app/` files;
 * `appCode`: the app's own server code (`app/`, `bootstrap/`, `src/`), tests and generated files aside.
 */
export function missingMiddleware(m: Pick<PluginManifest, 'id' | 'actions' | 'limits'>, code: readonly PluginCode[], appCode: readonly string[]): ManifestIssue[] {
  const app = appCode.map(withoutComments);
  const issues: ManifestIssue[] = [];
  const check = (path: string, use: Omit<MiddlewareUse, 'line'>): void => {
    const { kind, name } = use;
    if (name === null) return;
    if (kind === 'middleware' && name.startsWith(PREFIX)) {
      const limit = name.slice(PREFIX.length);
      if (!Object.hasOwn(m.limits ?? {}, limit)) issues.push({ path, key: 'plugins.compose.undeclared_limit', params: { id: m.id, limit } });
      return;
    }
    if (kind === 'middleware' && (FRAMEWORK_NAMES.has(name) || FRAMEWORK_PREFIXES.some((p) => name.startsWith(p)))) return;
    if (!appHas(kind, name, app)) issues.push({ path, key: 'plugins.compose.missing_middleware', params: { id: m.id, middleware: name } });
  };
  for (const [action, spec] of Object.entries(m.actions ?? {})) for (const name of spec.middleware ?? []) check(`plugins/${m.id}/plugin.json#actions.${action}.middleware`, { kind: 'middleware', name });
  for (const { path, source } of code) for (const use of middlewareUses(source)) check(`${path}:${use.line}`, use);
  return issues;
}
