/**
 * The Worker entry: `createKernel({ app, routes, middleware, global, limiters })`.
 *
 * Per request: boot the app once, open a request-scoped container, run the
 * global middleware around routing, then group → route middleware around the
 * action. Every error ends as the envelope; nothing leaks a stack.
 */
import { AppError } from '@solobrand/core';
import type { Application } from '@solobrand/core';
import { httpTokens } from './tokens.js';
import type { HttpContext, Kernel, KernelOptions, Middleware } from '../contracts.js';
import { routeKey, throttleKey, THROTTLE_MIDDLEWARE, type RouteInfo, type ThrottleInfo } from './keys.js';
import { Context, isMethod } from '../context/context.js';
import { RouterImpl, type Route, type RouteStep } from '../router/router.js';
import { envelopeResponse, renderError, translatorFor } from './errors.js';
import { registerHttpMessages } from './messages.js';
import { runPipeline } from './pipeline.js';
import { runAction } from './form-request.js';

function resolveSteps(route: Route, options: KernelOptions): Middleware[] {
  const named = options.middleware ?? {};
  return route.steps.map((step: RouteStep): Middleware => {
    if (step.kind === 'middleware') {
      const mw = named[step.name];
      if (!mw) throw new AppError('internal', 'errors.middleware_unknown', { params: { middleware: step.name } });
      return mw;
    }
    const limit = options.limiters?.[step.limiter];
    if (!limit) throw new AppError('internal', 'errors.limiter_unknown', { params: { limiter: step.limiter } });
    const throttle = named[THROTTLE_MIDDLEWARE];
    // Fail closed: a route that asks for a limit never runs without one.
    if (!throttle) throw new AppError('internal', 'errors.throttle_middleware_missing', { params: { limiter: step.limiter } });
    const info: ThrottleInfo = { name: step.limiter, limit };
    return (ctx, next) => {
      ctx.locals.set(throttleKey, info);
      return throttle(ctx, next);
    };
  });
}

function stripBody(res: Response): Response {
  return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
}

export function createKernel(options: KernelOptions): Kernel {
  const app: Application = options.app;
  const router = new RouterImpl();
  options.routes(router);
  const routes = router.freeze();

  // Misconfiguration fails here, at deploy/boot time, never mid-request.
  const named = options.middleware ?? {};
  const global = (options.global ?? []).map((name) => {
    const mw = named[name];
    if (!mw) throw new AppError('internal', 'errors.middleware_unknown', { params: { middleware: name } });
    return mw;
  });
  const chains = new Map<Route, Middleware[]>();
  for (const route of routes) chains.set(route, resolveSteps(route, options));

  registerHttpMessages(app);

  let booting: Promise<void> | null = null;
  const boot = async (): Promise<void> => {
    if (app.booted) return;
    booting ??= app.boot().catch((e: unknown) => {
      booting = null;
      throw e;
    });
    await booting;
  };

  const dispatch = async (ctx: Context): Promise<Response> => {
    try {
      const match = router.match(ctx.method, ctx.url.pathname);
      if (match.kind === 'not_found') throw new AppError('not_found');
      const allow = match.allowed.join(', ');
      if (ctx.method === 'OPTIONS') return new Response(null, { status: 204, headers: { allow } });
      if (match.kind === 'method_not_allowed') {
        const t = translatorFor(app, ctx.request);
        return envelopeResponse(405, { data: null, message: t.t('errors.method_not_allowed') }, { allow });
      }
      ctx.params = Object.freeze({ ...match.params });
      const info: RouteInfo = { name: match.route.name, pattern: match.route.path.pattern, method: match.route.method };
      ctx.locals.set(routeKey, info);
      const res = await runPipeline(chains.get(match.route) ?? [], ctx, () => runAction(match.route.action, ctx));
      return ctx.method === 'HEAD' ? stripBody(res) : res;
    } catch (error) {
      const res = renderError(error, app, ctx.request);
      return ctx.method === 'HEAD' ? stripBody(res) : res;
    }
  };

  return {
    async fetch(request: Request, _env: Readonly<Record<string, unknown>>, execution: ExecutionContext): Promise<Response> {
      try {
        await boot();
      } catch (error) {
        return renderError(error, app, request);
      }
      const method = request.method.toUpperCase();
      if (!isMethod(method)) {
        // TRACE, CONNECT, made-up verbs: never routed.
        const found = router.match('OPTIONS', new URL(request.url).pathname);
        if (found.kind === 'not_found') return renderError(new AppError('not_found'), app, request);
        const t = translatorFor(app, request);
        return envelopeResponse(405, { data: null, message: t.t('errors.method_not_allowed') }, { allow: found.allowed.join(', ') });
      }
      let ctx: Context;
      try {
        const container = app.scope();
        ctx = new Context({ request, app, container, execution, ...(options.maxBody !== undefined ? { maxBody: options.maxBody } : {}) });
        container.instance<HttpContext>(httpTokens.context, ctx);
        container.instance(httpTokens.router, router);
      } catch (error) {
        return renderError(error, app, request);
      }
      try {
        const res = await runPipeline(global, ctx, () => dispatch(ctx));
        return method === 'HEAD' && res.body ? stripBody(res) : res;
      } catch (error) {
        const res = renderError(error, app, request);
        return method === 'HEAD' ? stripBody(res) : res;
      }
    },
  };
}
