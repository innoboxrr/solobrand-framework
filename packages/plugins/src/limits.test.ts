/** P24-325: a plugin brings its own limits, and one that lacks something stops alone. */
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, rateLimitMigration, respond, type Kernel, type Middleware, type Router } from '@solobrand/http';
import { createTestApp, type TestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { defineAppPlugin, definePlugins, type PluginInput, type PluginSet } from './compose.js';
import { contractsToken, defineContract, provide } from './contracts.js';
import { middlewareUses, missingMiddleware } from './limits.js';
import { parsePluginManifest, type PluginManifest } from './manifest.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { plugin } from './resolve.test.js';

const CART = [{ max: 2, perSeconds: 60 }, { max: 100, perSeconds: 3600 }];
const manifest = (id: string, patch: Record<string, unknown> = {}): unknown => JSON.parse(JSON.stringify(plugin(id, { framework: '^0.2.18', ...patch }))) as unknown;
const problems = (patch: Record<string, unknown>): string[] => {
  const r = parsePluginManifest(manifest('s.e.cart', patch));
  return r.ok ? [] : [...new Set(r.issues.map((i) => i.key))];
};

interface Booted {
  readonly t: TestApp;
  readonly app: Application;
  readonly logs: { message: string; context?: unknown }[];
  status(path: string): Promise<number>;
}
async function boot(plugins: PluginInput[], middleware: Record<string, Middleware> = {}, table = true): Promise<Booted> {
  const set: PluginSet = definePlugins({ context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.18' }, plugins });
  const database: ServiceProvider = { name: 'test.database', register: (app) => void app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database)) };
  let running: Application | null = null;
  const logs: Booted['logs'] = [];
  const kernel = (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
    const app = createApplication({ env, providers: [database, pluginsProvider({ set, authorize: () => true })] });
    app.logger.error = (message: string, context?: unknown) => void logs.push({ message, context });
    running = app;
    return { kernel: createKernel({ app, routes: (r) => void r.get('/home', () => respond({ home: true })), middleware: { auth: async () => new Response(null, { status: 401 }), ...middleware } }), app };
  };
  const t = await createTestApp({ kernel, migrations: table ? [rateLimitMigration, ...set.migrations] : set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
  return { t, app: running as unknown as Application, logs, status: async (path) => (await t.request(path)).status };
}
const cartRoutes = (name: string) => (r: Router): void => r.group({ prefix: '/api/public/cart', middleware: [name] }, (g) => void g.get('/', () => respond({ lines: [] })));
const on = (b: Booted, id: string) => b.app.make(pluginsToken).activate(id);

describe('plugin.json limits', () => {
  it('is kept in the manifest; a bad one, or a framework that does not know the field, is refused', () => {
    const r = parsePluginManifest(manifest('s.e.cart', { limits: { cart: CART } }));
    expect(r.ok && r.manifest.limits).toEqual({ cart: CART });
    for (const limits of [{ cart: [] }, { cart: [{ max: 0, perSeconds: 60 }] }, { cart: [{ max: 5 }] }, { cart: [{ max: 1.5, perSeconds: 60 }] }, { 'a:b': CART }, { 'a/b': CART }, { cart: { max: 5, perSeconds: 60 } }]) {
      expect(problems({ limits }), JSON.stringify(limits)).toEqual(['plugins.manifest.invalid_field']);
    }
    expect(problems({ limits: { cart: CART }, framework: '^0.2.1' })).toEqual(['plugins.manifest.limits_framework']);
    expect(problems({ framework: '^0.2.1' })).toEqual([]);
  });

  it('`limit:cart` counts and refuses with 429, on its routes, a route\'s own chain, publicRoutes and an action', async () => {
    const action = { label: { es: 'x', en: 'x' }, description: { es: 'x', en: 'x' }, kind: 'read', who: { public: true }, risk: 'safe', undone_by: 'nothing', surfaces: ['ui'], route: 'POST /api/public/cart/items', middleware: ['limit:cart'] };
    const b = await boot([
      {
        manifest: manifest('s.e.cart', { limits: { cart: CART, chain: [{ max: 1, perSeconds: 60 }], open: [{ max: 1, perSeconds: 60 }] }, actions: { 'cart.add_item': action } }),
        app: defineAppPlugin({
          routes: (r) => {
            cartRoutes('limit:cart')(r);
            r.get('/api/public/cart/chain', () => respond({})).middleware('limit:chain');
          },
          publicRoutes: (r) => void r.get('/feed.xml', () => respond({})).middleware('limit:open'),
          actions: { 'cart.add_item': { handle: async () => ({}) } },
        }),
      },
    ]);
    await on(b, 's.e.cart');
    expect([await b.status('/api/public/cart'), await b.status('/api/public/cart'), await b.status('/api/public/cart')]).toEqual([200, 200, 429]);
    expect((await b.t.request('/api/public/cart/items', { method: 'POST', json: {} })).status).toBe(429);
    expect([await b.status('/api/public/cart/chain'), await b.status('/api/public/cart/chain')]).toEqual([200, 429]);
    expect([await b.status('/feed.xml'), await b.status('/feed.xml')]).toEqual([200, 429]);
    expect(b.logs).toEqual([]);
  });

  it('a limit is its plugin\'s: neither the app\'s middleware nor another plugin\'s limit of that name', async () => {
    let app = 0;
    const b = await boot(
      [
        { manifest: manifest('s.e.cart', { limits: { cart: [{ max: 1, perSeconds: 60 }] } }), app: defineAppPlugin({ routes: cartRoutes('limit:cart') }) },
        { manifest: manifest('s.e.other', { limits: { cart: [{ max: 1, perSeconds: 60 }] } }), app: defineAppPlugin({ routes: (r) => void r.get('/api/public/other', () => respond({})).middleware('limit:cart') }) },
      ],
      { cart: async (_c, next) => (app++, next()) },
    );
    await on(b, 's.e.cart');
    await on(b, 's.e.other');
    expect([await b.status('/api/public/cart'), await b.status('/api/public/other'), await b.status('/api/public/cart')]).toEqual([200, 200, 429]);
    expect(app).toBe(0);
  });

  it('a limit called `auth` signs nobody in: the route still asks for a session', async () => {
    const b = await boot([{ manifest: manifest('s.e.cart', { limits: { auth: CART } }), app: defineAppPlugin({ routes: (r) => r.group({ middleware: ['limit:auth'] }, (g) => void g.get('/api/cart', () => respond({ open: true }))) }) }]);
    await on(b, 's.e.cart');
    expect(await b.status('/api/cart')).toBe(401);
  });

  it('an app whose migrations never made the counters still limits', async () => {
    const b = await boot([{ manifest: manifest('s.e.cart', { limits: { cart: [{ max: 1, perSeconds: 60 }] } }), app: defineAppPlugin({ routes: cartRoutes('limit:cart') }) }], {}, false);
    await on(b, 's.e.cart');
    expect([await b.status('/api/public/cart'), await b.status('/api/public/cart')]).toEqual([200, 429]);
  });
});

describe('a plugin that asks for middleware the app does not have', () => {
  const notes = defineContract<{ list(): string[] }>('demo.notes', '1.0.0');
  const heard: string[] = [];
  const lame = (name: string): PluginInput => ({
    manifest: manifest('s.e.cart', { provides: { 'demo.notes': '1.0.0' }, events: { emits: [], listens: ['order.paid'] } }),
    app: defineAppPlugin({
      provides: [provide(notes, { list: () => [] })],
      listeners: { 'order.paid': (() => void heard.push('cart')) as never },
      routes: (r) => {
        r.get('/api/public/cart/open', () => respond({ open: true }));
        cartRoutes(name)(r);
      },
    }),
  });
  const fine: PluginInput = { manifest: manifest('s.e.fine'), app: defineAppPlugin({ routes: (r) => void r.get('/api/public/fine', () => respond({})) }) };

  it.each(['cart', 'public-form', 'discount-code', 'limit:cart', 'limit:s.e.fine/cart'])('%s: the app and the other plugins answer; that plugin is off whatever its switch says', async (name) => {
    heard.length = 0;
    const b = await boot([lame(name), fine, { manifest: manifest('s.e.needs', { requires: { 's.e.cart': '^1' } }) }, { manifest: manifest('s.e.asks', { consumes: { 'demo.notes': '^1' } }) }]);
    // Turned on when the app still had it.
    for (const id of ['s.e.cart', 's.e.fine', 's.e.needs', 's.e.asks']) await b.t.db.execute("insert into _plugin_states (plugin_id, version, active, settings) values (?, '1.0.0', 1, '{}')", [id]);
    expect([await b.status('/home'), await b.status('/api/public/fine'), await b.status('/api/public/cart'), await b.status('/api/public/cart/open')]).toEqual([200, 200, 404, 404]);
    const registry = b.app.make(pluginsToken);
    expect(await registry.active()).toEqual(['s.e.fine']);
    expect(await registry.isActive('s.e.cart')).toBe(false);
    const states = Object.fromEntries((await registry.states()).map((s) => [s.id, [s.active, s.missingMiddleware]]));
    expect(states).toEqual({ 's.e.cart': [false, [name]], 's.e.needs': [false, [name]], 's.e.asks': [false, [name]], 's.e.fine': [true, undefined] });
    await expect(registry.activate('s.e.cart')).rejects.toMatchObject({ code: 'invalid_state', messageKey: 'plugins.errors.missing_middleware' });
    await b.app.events.emit('order.paid', {});
    expect(heard).toEqual([]);
    expect(await b.app.make(contractsToken).implementations(notes)).toEqual([]);
    expect(b.logs).toEqual([{ message: 'plugins.not_started', context: { plugin: 's.e.cart', missing: name } }]);
    // It can still be turned off.
    await registry.deactivate('s.e.needs');
    await registry.deactivate('s.e.asks');
    await registry.deactivate('s.e.cart');
  });

  it('the same plugin in an app that has it works as before', async () => {
    const b = await boot([lame('cart')], { cart: async (_c, next) => next() });
    await on(b, 's.e.cart');
    expect(await b.status('/api/public/cart')).toBe(200);
  });
});

describe('missingMiddleware', () => {
  const m = (patch: Partial<PluginManifest> = {}): Pick<PluginManifest, 'id' | 'actions' | 'limits'> => ({ id: 's.e.cart', ...patch });
  const code = (source: string) => [{ path: 'plugins/s.e.cart/app/index.ts', source }];
  const missing = (source: string, app: string[] = [], patch: Partial<PluginManifest> = {}) => missingMiddleware(m(patch), code(source), app).map((i) => [i.path, i.key, i.params?.['middleware'] ?? i.params?.['limit']]);

  it('reads groups, chains and throttles, with their line; a comment is no use of it', () => {
    expect(middlewareUses("// .middleware('no')\nr.group({ prefix: 'https://x', middleware: ['auth', \"cart\"] }, (g) => {\n  g.get('/', h).name('x').middleware('a', NAME).throttle('login');\n});")).toEqual([
      { kind: 'middleware', name: 'auth', line: 2 },
      { kind: 'middleware', name: 'cart', line: 2 },
      { kind: 'middleware', name: 'a', line: 3 },
      { kind: 'middleware', name: null, line: 3 },
      { kind: 'limiter', name: 'login', line: 3 },
    ]);
    expect(middlewareUses('r.get("/", h).middleware(`scope:${x}`, ...names, pick("a"));').some((u) => u.name === null)).toBe(true);
  });

  it('the framework\'s are always there; `buyer` only in an app with buyers', () => {
    expect(missing("r.get('/', h).middleware('auth', 'auth:session', 'scope:x:read', 'verified', 'guest', 'plugin:a.b.c')")).toEqual([]);
    expect(missing("r.get('/', h).middleware('buyer')")).toEqual([['plugins/s.e.cart/app/index.ts:1', 'plugins.compose.missing_middleware', 'buyer']]);
    expect(missing("r.get('/', h).middleware('buyer')", ['providers: [buyersProvider({})]'])).toEqual([]);
  });

  it('the app\'s: named in its kernel or registered by a provider; using it, or a comment, is not having it', () => {
    const use = "r.get('/', h).middleware('public-form')";
    const lost = [['plugins/s.e.cart/app/index.ts:1', 'plugins.compose.missing_middleware', 'public-form']];
    expect(missing(use)).toEqual(lost);
    expect(missing(use, ["const middleware = { 'public-form': rateLimit([]) };"])).toEqual([]);
    expect(missing(use, ["k.middleware('public-form', mw);"])).toEqual([]);
    expect(missing("r.get('/', h).middleware('cart')", ['const middleware = { cart: rateLimit([]) };'])).toEqual([]);
    expect(missing("r.get('/', h).middleware('tier:gold')", ["k.middlewareFactory('tier', f);"])).toEqual([]);
    for (const app of ["r.group({ middleware: ['public-form'] }, f)", "r.post('/x', h).middleware('public-form')", "// middleware 'public-form': gone", "const labels = { 'public-form': 'Form' };"]) expect(missing(use, [app]), app).toEqual(lost);
    expect(missing("r.get('/', h).throttle('login')")).toEqual([['plugins/s.e.cart/app/index.ts:1', 'plugins.compose.missing_middleware', 'login']]);
    expect(missing("r.get('/', h).throttle('login')", ['createKernel({ limiters: { login: { max: 5, perSeconds: 60 } } })'])).toEqual([]);
  });

  it('a limit must be its own, in its code and in its actions', () => {
    expect(missing("r.get('/', h).middleware('limit:cart')", ["const middleware = { 'limit:cart': x };"])).toEqual([['plugins/s.e.cart/app/index.ts:1', 'plugins.compose.undeclared_limit', 'cart']]);
    expect(missing("r.get('/', h).middleware('limit:cart')", [], { limits: { cart: CART } })).toEqual([]);
    const actions = { 'cart.add': { middleware: ['cart', 'limit:x'] } } as unknown as NonNullable<PluginManifest['actions']>;
    expect(missing('', [], { actions })).toEqual([
      ['plugins/s.e.cart/plugin.json#actions.cart.add.middleware', 'plugins.compose.missing_middleware', 'cart'],
      ['plugins/s.e.cart/plugin.json#actions.cart.add.middleware', 'plugins.compose.undeclared_limit', 'x'],
    ]);
  });
});
