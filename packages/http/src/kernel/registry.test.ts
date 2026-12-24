import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { httpTokens } from './tokens.js';
import type { KernelRegistry } from './registry.js';
import { createKernelRegistry, kernelRegistry, kernelRegistryToken } from './registry.js';
import { createKernel } from './kernel.js';
import type { Middleware, Router } from '../contracts.js';
import { execution, fakeApp, type FakeApp } from './fakes.test.js';

const tagged =
  (tag: string): Middleware =>
  async (_ctx, next) => {
    const res = await next();
    res.headers.append('x-chain', tag);
    return res;
  };

/** A provider-ish app: registry filled by `boot()`, like authProvider would. */
function appWithProvider(register: (k: KernelRegistry) => void): FakeApp {
  const app = fakeApp();
  const boot = app.boot.bind(app);
  app.boot = async () => {
    register(kernelRegistry(app));
    await boot();
  };
  return app;
}

const get = (k: ReturnType<typeof createKernel>, path: string, init: RequestInit = {}) => k.fetch(new Request(`https://app.test${path}`, init), {}, execution);

describe('KernelRegistry', () => {
  it('kernelRegistry(app) creates one registry per app and binds it', () => {
    const app = fakeApp();
    const r = kernelRegistry(app);
    expect(kernelRegistry(app)).toBe(r);
    expect(app.make(kernelRegistryToken)).toBe(r);
    expect(kernelRegistry(fakeApp())).not.toBe(r);
  });

  it('providers registering during boot contribute routes, middleware and globals', async () => {
    const app = appWithProvider((k) => {
      k.routes((r) => r.group({ prefix: '/auth', name: 'auth.' }, (g) => void g.get('/me', () => Response.json({ me: 1 })).name('me').middleware('auth')));
      k.middleware('auth', tagged('auth'));
      k.global('cookies');
      k.middleware('cookies', tagged('cookies'));
    });
    const kernel = createKernel({ app, routes: (r) => void r.get('/', (ctx) => Response.json({ url: ctx.container.make(httpTokens.router).url('auth.me') })) });
    const me = await get(kernel, '/auth/me');
    expect(await me.json()).toEqual({ me: 1 });
    expect(me.headers.get('x-chain')).toBe('auth, cookies');
    expect(await (await get(kernel, '/')).json()).toEqual({ url: '/auth/me' });
  });

  it('the app’s global list controls order; a provider global it already lists is not duplicated', async () => {
    const app = appWithProvider((k) => {
      k.middleware('session', tagged('session'));
      k.global('session');
    });
    const kernel = createKernel({
      app,
      routes: (r) => void r.get('/', () => new Response('ok')),
      middleware: { headers: tagged('headers'), csrf: tagged('csrf') },
      global: ['headers', 'session', 'csrf'],
    });
    // onion: innermost appends first
    expect((await get(kernel, '/')).headers.get('x-chain')).toBe('csrf, session, headers');
  });

  it('optional routes that name what nobody has: they are 404, their owner is told once, everything else serves', async () => {
    const told: (readonly string[])[] = [];
    let ran = 0;
    const app = appWithProvider((k) => {
      k.routes((r) => void r.get('/before', () => new Response('ok')));
      k.routes(
        (r) => {
          r.get('/lame', () => (ran++, new Response('open'))).middleware('ghost', 'ghost');
          r.get('/slow', () => (ran++, new Response('open'))).throttle('nobody');
          r.get('/whole', () => new Response('ok'));
        },
        { unresolved: (names) => void told.push(names) },
      );
      k.routes((r) => void r.get('/after', () => new Response('ok')), { unresolved: () => void told.push(['never']) });
    });
    const kernel = createKernel({ app, routes: (r) => void r.get('/', () => new Response('ok')) });
    const status = async (path: string) => (await get(kernel, path)).status;
    expect([await status('/'), await status('/before'), await status('/after'), await status('/whole'), await status('/lame'), await status('/slow')]).toEqual([200, 200, 200, 200, 404, 404]);
    expect(told).toEqual([['ghost', 'nobody']]);
    expect(ran).toBe(0);
  });

  it('the app\'s own routes, and a provider\'s that are not optional, still fail the boot', async () => {
    for (const where of ['app', 'provider']) {
      const lame = (r: Router): void => void r.get('/lame', () => new Response('open')).middleware('ghost');
      const app = appWithProvider((k) => {
        k.routes((r) => void r.get('/fine', () => new Response('ok')), { unresolved: () => undefined });
        if (where === 'provider') k.routes(lame);
      });
      const kernel = createKernel({ app, routes: where === 'app' ? lame : () => {} });
      expect((await get(kernel, '/fine')).status, where).toBe(500);
    }
  });

  it('middlewareFactory resolves prefix:arg, built once per name', async () => {
    const built: string[] = [];
    const app = appWithProvider((k) =>
      k.middlewareFactory('scope:*', (scope) => {
        built.push(scope);
        return async (ctx, next) => (ctx.request.headers.get('x-scope') === scope ? next() : Response.json({ data: null }, { status: 403 }));
      }),
    );
    const kernel = createKernel({
      app,
      routes: (r) => {
        r.get('/r', () => new Response('read')).middleware('scope:bookings.read');
        r.get('/r2', () => new Response('read2')).middleware('scope:bookings.read');
        r.post('/r', () => new Response('write')).middleware('scope:bookings.write');
      },
    });
    expect((await get(kernel, '/r')).status).toBe(403);
    expect((await get(kernel, '/r', { headers: { 'x-scope': 'bookings.read' } })).status).toBe(200);
    expect((await get(kernel, '/r', { method: 'POST', headers: { 'x-scope': 'bookings.read' } })).status).toBe(403);
    expect(built).toEqual(['bookings.read', 'bookings.write']);
  });

  it('an unknown prefix or an empty argument is a boot error (fail closed)', async () => {
    for (const name of ['nope:x', 'scope:', ':x']) {
      const app = appWithProvider((k) => k.middlewareFactory('scope', () => async (_c, n) => n()));
      const kernel = createKernel({ app, routes: (r) => void r.get('/', () => new Response('open')).middleware(name) });
      expect((await get(kernel, '/')).status).toBe(500);
    }
  });

  it('two owners for one middleware or limiter name is a boot error, not a silent override', async () => {
    const app = appWithProvider((k) => k.middleware('auth', tagged('provider')));
    const kernel = createKernel({ app, routes: (r) => void r.get('/', () => new Response('ok')), middleware: { auth: tagged('app') } });
    expect((await get(kernel, '/')).status).toBe(500);
    const app2 = appWithProvider((k) => k.limiter('login', { max: 1, perSeconds: 1 }));
    const k2 = createKernel({ app: app2, routes: (r) => void r.get('/', () => new Response('ok')), limiters: { login: { max: 5, perSeconds: 60 } } });
    expect((await get(k2, '/')).status).toBe(500);
  });

  it('provider limiters feed route.throttle()', async () => {
    const seen: unknown[] = [];
    const { throttleKey } = await import('./keys.js');
    const app = appWithProvider((k) => {
      k.limiter('login', { max: 5, perSeconds: 60 });
      k.middleware('throttle', async (ctx, next) => {
        seen.push(ctx.locals.get(throttleKey));
        return next();
      });
    });
    const kernel = createKernel({ app, routes: (r) => void r.post('/login', () => new Response('ok')).throttle('login') });
    expect((await get(kernel, '/login', { method: 'POST' })).status).toBe(200);
    expect(seen).toEqual([{ name: 'login', limit: { max: 5, perSeconds: 60 } }]);
  });

  it('a provider route that collides with an app route is a boot error', async () => {
    const app = appWithProvider((k) => k.routes((r) => void r.get('/me', () => new Response('provider'))));
    const kernel = createKernel({ app, routes: (r) => void r.get('/me', () => new Response('app')) });
    expect((await get(kernel, '/me')).status).toBe(500);
  });

  it('refuses bad names and late registration', async () => {
    const r = createKernelRegistry();
    expect(() => r.middleware('bad name', async (_c, n) => n())).toThrow(AppError);
    expect(() => r.middleware('ok', 'x' as unknown as Middleware)).toThrow(AppError);
    expect(() => r.routes('x' as unknown as (router: Router) => void)).toThrow(AppError);
    r.middleware('dup', async (_c, n) => n());
    expect(() => r.middleware('dup', async (_c, n) => n())).toThrow(AppError);
    r.middlewareFactory('scope', () => async (_c, n) => n());
    expect(() => r.middlewareFactory('scope:*', () => async (_c, n) => n())).toThrow(AppError);

    const app = fakeApp();
    const reg = kernelRegistry(app);
    const kernel = createKernel({ app, routes: (rt) => void rt.get('/', () => new Response('ok')) });
    expect((await get(kernel, '/')).status).toBe(200);
    expect(() => reg.middleware('late', async (_c, n) => n())).toThrow(AppError);
  });

  it('a foreign object bound at the token is refused', async () => {
    const app = fakeApp();
    app.instance(kernelRegistryToken, { routes() {}, middleware() {}, middlewareFactory() {}, global() {}, limiter() {} });
    const kernel = createKernel({ app, routes: (rt) => void rt.get('/', () => new Response('ok')) });
    expect((await get(kernel, '/')).status).toBe(500);
  });
});
