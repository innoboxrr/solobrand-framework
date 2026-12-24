/**
 * The Worker entry: `createKernel({ app, routes, middleware, global, limiters })`.
 *
 * Per request: boot the app once, then (first time only) build the routes and
 * middleware from the options plus what providers put in the KernelRegistry;
 * open a request-scoped container, run the global middleware around routing,
 * then group → route middleware around the action. Every error ends as the
 * envelope, rendered inside the pipeline so outer middleware still decorates
 * it; nothing leaks a stack.
 */
import { applicationIn, AppError } from '@solobrand/core';
import type { Application } from '@solobrand/core';
import { httpTokens } from './tokens.js';
import type { HttpContext, Kernel, KernelOptions, Middleware, RateLimit } from '../contracts.js';
import { routeKey, throttleKey, THROTTLE_MIDDLEWARE, type RouteInfo, type ThrottleInfo } from './keys.js';
import { Context, isMethod } from '../context/context.js';
import { RouterImpl, type Route, type RouteStep } from '../router/router.js';
import { envelopeResponse, renderError, translatorFor } from './errors.js';
import { registerHttpMessages } from './messages.js';
import { runPipeline } from './pipeline.js';
import { runAction } from './form-request.js';
import { readContributions, type MiddlewareFactory } from './registry.js';
import { testHookWarning } from '../context/test-principal.js';
import { builtFile } from './built-files.js';

interface Built {
  readonly router: RouterImpl;
  readonly global: readonly Middleware[];
  readonly chains: ReadonlyMap<Route, readonly Middleware[]>;
}

/** Name → middleware: exact names first, then `prefix:arg` through a factory (built once per name). */
class MiddlewareTable {
  private readonly built = new Map<string, Middleware>();
  constructor(
    private readonly named: ReadonlyMap<string, Middleware>,
    private readonly factories: ReadonlyMap<string, MiddlewareFactory>,
  ) {}

  has(name: string): boolean {
    return this.named.has(name);
  }

  resolve(name: string): Middleware {
    const exact = this.named.get(name);
    if (exact) return exact;
    const cached = this.built.get(name);
    if (cached) return cached;
    const at = name.indexOf(':');
    const factory = at > 0 ? this.factories.get(name.slice(0, at)) : undefined;
    const arg = at > 0 ? name.slice(at + 1) : '';
    if (!factory || arg === '') throw new AppError('internal', 'errors.middleware_unknown', { params: { middleware: name } });
    const mw = factory(arg);
    if (typeof mw !== 'function') throw new AppError('internal', 'errors.kernel_middleware_invalid', { params: { middleware: name } });
    this.built.set(name, mw);
    return mw;
  }
}

function build(options: KernelOptions, app: Application): Built {
  const extra = readContributions(app);

  const named = new Map<string, Middleware>(Object.entries(options.middleware ?? {}));
  for (const [name, mw] of extra?.middleware ?? []) {
    // Two owners for one name is ambiguous: refuse rather than let one silently win.
    if (named.has(name)) throw new AppError('internal', 'errors.middleware_duplicate', { params: { middleware: name } });
    named.set(name, mw);
  }
  const table = new MiddlewareTable(named, extra?.factories ?? new Map());

  const limiters = new Map<string, RateLimit>(Object.entries(options.limiters ?? {}));
  for (const [name, limit] of extra?.limiters ?? []) {
    if (limiters.has(name)) throw new AppError('internal', 'errors.limiter_duplicate', { params: { limiter: name } });
    limiters.set(name, limit);
  }

  const router = new RouterImpl();
  options.routes(router);
  // Optional routes (a plugin's): from which registration order on, and who is told what they lack.
  const optional: { from: number; to: number; lacks: Set<string>; tell: (names: readonly string[]) => void }[] = [];
  for (const { fn, unresolved } of extra?.routes ?? []) {
    const from = router.routes().length;
    fn(router);
    if (unresolved !== undefined) optional.push({ from, to: router.routes().length, lacks: new Set(), tell: unresolved });
  }
  const routes = router.freeze();

  const globalNames = [...(options.global ?? [])];
  for (const name of extra?.global ?? []) if (!globalNames.includes(name)) globalNames.push(name);
  const global = globalNames.map((name) => table.resolve(name));

  const chains = new Map<Route, Middleware[]>();
  for (const route of routes) {
    const resolve = (step: RouteStep): Middleware => {
      if (step.kind === 'middleware') return table.resolve(step.name);
      const limit = limiters.get(step.limiter);
      if (!limit) throw new AppError('internal', 'errors.limiter_unknown', { params: { limiter: step.limiter } });
      // Fail closed: a route that asks for a limit never runs without one.
      if (!table.has(THROTTLE_MIDDLEWARE)) throw new AppError('internal', 'errors.throttle_middleware_missing', { params: { limiter: step.limiter } });
      const throttle = table.resolve(THROTTLE_MIDDLEWARE);
      const info: ThrottleInfo = { name: step.limiter, limit };
      return (ctx, next) => {
        ctx.locals.set(throttleKey, info);
        return throttle(ctx, next);
      };
    };
    const owner = optional.find((o) => route.order >= o.from && route.order < o.to);
    chains.set(
      route,
      route.steps.map((step) => {
        if (owner === undefined) return resolve(step);
        try {
          return resolve(step);
        } catch {
          owner.lacks.add(step.kind === 'middleware' ? step.name : step.limiter);
          return () => Promise.reject(new AppError('not_found'));
        }
      }),
    );
  }
  for (const o of optional) if (o.lacks.size > 0) o.tell([...o.lacks]);
  return { router, global, chains };
}

function stripBody(res: Response): Response {
  return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/**
 * A response to a signed-in request (`ctx.user`) is that user's: without a `Cache-Control` of its
 * own it gets `private, no-store` (P24-249), so no shared cache or browser back-forward cache keeps
 * one user's data for the next. A handler that set its own `Cache-Control` keeps it.
 */
export function privateWhenSignedIn(res: Response, ctx: { readonly user: unknown }): Response {
  if (ctx.user === null || ctx.user === undefined || res.headers.has('Cache-Control')) return res;
  try {
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
  } catch {
    // Immutable headers (a fetched Response): the same response with a copy of them.
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', 'private, no-store');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
}

/** Kernel → boots it and builds its routes; its app. */
const readied = new WeakMap<Kernel, () => Promise<Application>>();

/**
 * A kernel's app, booted and with its routes built, without serving a request: what a cron asks to know
 * what the routes found out (P24-325: a plugin that lacks middleware). Rejects when the kernel would
 * answer every request with a 500.
 */
export async function readyKernel(kernel: Kernel): Promise<Application> {
  const ready = readied.get(kernel);
  if (ready === undefined) throw new AppError('internal', 'errors.kernel_registry_foreign');
  return ready();
}

export function createKernel(options: KernelOptions): Kernel {
  const app: Application = options.app;
  registerHttpMessages(app);

  let booting: Promise<void> | null = null;
  const boot = async (): Promise<void> => {
    if (app.booted) return;
    // A failed boot may be transient (a binding, a fetch): the next request retries.
    // createApplication's boot() is re-runnable and resumes where it stopped (AUD-35).
    booting ??= app.boot().catch((e: unknown) => {
      booting = null;
      throw e;
    });
    await booting;
  };

  // Built once, after boot (providers have registered). A build error is a
  // configuration error: it is kept, and every request is a 500 that logs it.
  let built: { ok: true; value: Built } | { ok: false; error: unknown } | null = null;
  const ready = (): Built => {
    if (!built) {
      try {
        built = { ok: true, value: build(options, app) };
      } catch (error) {
        built = { ok: false, error };
      }
    }
    if (!built.ok) throw built.error;
    return built.value;
  };

  // SEC-013: say it loudly, once, when the actingAs() flag is on outside a local origin.
  let checkedTestHook = false;
  const warnTestHook = (request: Request): void => {
    if (checkedTestHook) return;
    checkedTestHook = true;
    try {
      const warning = testHookWarning(app.env, request.url);
      if (warning) app.logger.warn(warning.message, warning.context);
    } catch {
      /* a warning must never fail a request */
    }
  };

  const dispatch = async (ctx: Context, kernel: Built): Promise<Response> => {
    const match = kernel.router.match(ctx.method, ctx.url.pathname);
    if (match.kind === 'not_found') throw new AppError('not_found');
    const allow = match.allowed.join(', ');
    if (ctx.method === 'OPTIONS') return new Response(null, { status: 204, headers: { allow } });
    if (match.kind === 'method_not_allowed') {
      const t = translatorFor(app, ctx.request);
      return envelopeResponse(405, { data: null, message: t.t('errors.method_not_allowed') }, { allow });
    }
    ctx.params = Object.freeze({ ...match.params });
    if (match.route.maxBody !== null) ctx.useRouteBodyLimit(match.route.maxBody);
    const info: RouteInfo = {
      name: match.route.name,
      pattern: match.route.path.pattern,
      method: match.route.method,
      middleware: match.route.steps.flatMap((step: RouteStep) => (step.kind === 'middleware' ? [step.name] : [])),
    };
    ctx.locals.set(routeKey, info);
    const render = (error: unknown): Response => renderError(error, app, ctx.request);
    return runPipeline(kernel.chains.get(match.route) ?? [], ctx, () => runAction(match.route.action, ctx), render);
  };

  // A verb outside the contract (PROPFIND, TRACE, made-up ones) is never routed: 405 with
  // what the path does allow, or 404. It still runs inside the global pipeline (AUD-36).
  const unrouted = async (ctx: Context, kernel: Built): Promise<Response> => {
    const found = kernel.router.match('OPTIONS', ctx.url.pathname);
    if (found.kind === 'not_found') throw new AppError('not_found');
    const t = translatorFor(app, ctx.request);
    return envelopeResponse(405, { data: null, message: t.t('errors.method_not_allowed') }, { allow: found.allowed.join(', ') });
  };

  const kernel: Kernel = {
    async fetch(request: Request, _env: Readonly<Record<string, unknown>>, execution: ExecutionContext): Promise<Response> {
      const file = await builtFile(request, _env);
      if (file !== null) return file;
      const isHead = request.method.toUpperCase() === 'HEAD';
      const finish = (res: Response): Response => (isHead && res.body ? stripBody(res) : res);
      const render = (error: unknown): Response => renderError(error, app, request);
      let kernel: Built;
      try {
        await boot();
        kernel = ready();
        warnTestHook(request);
      } catch (error) {
        return finish(render(error));
      }
      const routable = isMethod(request.method.toUpperCase());
      let ctx: Context;
      try {
        const container = app.scope();
        ctx = new Context({
          request,
          app: applicationIn(app, container),
          container,
          execution,
          ...(options.maxBody !== undefined ? { maxBody: options.maxBody } : {}),
          ...(routable ? {} : { allowUnknownMethod: true }),
        });
        container.instance<HttpContext>(httpTokens.context, ctx);
        container.instance(httpTokens.router, kernel.router);
      } catch (error) {
        return finish(render(error));
      }
      try {
        // Errors from routing and from inner global steps come back rendered
        // through `next()`, so secureHeaders & co. decorate them (SEC-008).
        const inner = routable ? () => dispatch(ctx, kernel) : () => unrouted(ctx, kernel);
        const res = await runPipeline(kernel.global, ctx, () => inner().catch(render), render);
        return finish(privateWhenSignedIn(res, ctx));
      } catch (error) {
        return finish(render(error));
      }
    },
  };
  readied.set(kernel, async () => {
    await boot();
    ready();
    return app;
  });
  return kernel;
}
