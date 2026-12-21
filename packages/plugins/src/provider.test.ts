/**
 * End to end through the real pieces: core's Application, http's kernel and router, db over
 * the in-memory D1, the validator — wired only by `pluginsProvider`.
 */
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, respond, type Kernel } from '@solobrand/http';
import { assertJsonPath, assertStatus, createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { defineAppPlugin, definePlugins, type PluginSet } from './compose.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { plugin } from './resolve.test.js';

const databaseProvider: ServiceProvider = {
  name: 'test.database',
  register(app) {
    app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database));
  },
};

const heard: unknown[] = [];
let registered = 0;

function makeSet(): PluginSet {
  return definePlugins({
    context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.4' },
    plugins: [
      {
        manifest: JSON.parse(JSON.stringify(plugin('s.e.catalogo', { settings: { token: 'secret|required|string' } }))) as unknown,
        app: defineAppPlugin({
          routes: (r) => {
            r.get('/api/catalogo', () => respond({ items: [] }));
            r.get('/api/public/catalogo', () => respond({ open: true }));
            r.group({ prefix: '/api/buyer/catalogo' }, (g) => g.get('/', () => respond({ buyer: true })));
            r.group({ prefix: '/api/catalogo-admin', middleware: ['auth'] }, (g) => g.get('/', () => respond({ admin: true })));
            r.post('/api/catalogo/import', () => respond({ imported: true })).middleware('auth');
            r.resource('catalogo-items', { index: () => respond({ resource: true }) });
          },
          publicRoutes: (r) => r.post('/webhooks/catalogo', () => respond({ hook: true })),
          listeners: { 'pedido.pagado': ((payload: unknown) => void heard.push(payload)) as never },
          register: () => void registered++,
        }),
        migrations: [{ name: '2026_12_01_100000_catalogo_create_productos_table', up: (s) => s.create('catalogo_productos', (t) => t.id()), down: (s) => s.dropIfExists('catalogo_productos') }],
        messages: { es: { 'catalogo.titulo': 'Catálogo', 'catalogo.vacio': 'Sin productos' }, en: { 'catalogo.titulo': 'Catalog', 'catalogo.vacio': 'No products' } },
      },
      { manifest: JSON.parse(JSON.stringify(plugin('s.e.pedidos', { requires: { 's.e.catalogo': '^1' } }))) as unknown },
    ],
  });
}

function kernel(set: PluginSet, admin: boolean) {
  return (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
    const app = createApplication({
      env,
      // The app customizes one of the plugin's texts in its own lang/: the app's wins.
      messages: { es: { 'catalogo.titulo': 'Nuestra tienda' } },
      providers: [databaseProvider, pluginsProvider(admin ? { set, authorize: (ctx) => ctx.request.headers.get('x-admin') === 'yes' } : { set, prefix: '/plugins' })],
    });
    // A stand-in for @solobrand/auth's `auth`: a session is the header `x-user`; it counts its runs.
    const auth = async (ctx: { request: Request }, next: () => Promise<Response>): Promise<Response> => {
      authRuns++;
      return ctx.request.headers.get('x-user') === null ? new Response(null, { status: 401 }) : next();
    };
    return { kernel: createKernel({ app, routes: () => {}, middleware: { auth } }), app };
  };
}
let authRuns = 0;

const boot = async (admin = true) => {
  const set = makeSet();
  return createTestApp({ kernel: kernel(set, admin), migrations: set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
};
const asAdmin = { headers: { 'x-admin': 'yes' } };
const signedIn = { headers: { 'x-user': '1' } };

describe('pluginsProvider', () => {
  it('an inactive plugin route is a 404; active, it answers', async () => {
    const t = await boot();
    expect(registered).toBeGreaterThan(0);
    await assertStatus(await t.request('/api/catalogo'), 404);
    await t.app.make(pluginsToken).activate('s.e.catalogo');
    const res = await t.request('/api/catalogo', signedIn);
    await assertStatus(res, 200);
    await assertJsonPath(res, 'data.items', []);
  });

  it('registers the plugins’ texts without overwriting the app’s own', async () => {
    const t = await boot();
    const es = t.app.i18n.withLocale('es');
    expect(es.t('catalogo.titulo')).toBe('Nuestra tienda');
    expect(es.t('catalogo.vacio')).toBe('Sin productos');
    expect(t.app.i18n.withLocale('en').t('catalogo.titulo')).toBe('Catalog');
  });

  it('a plugin’s texts outside its module fail the composition', () => {
    expect(() =>
      definePlugins({
        context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.4' },
        plugins: [{ manifest: JSON.parse(JSON.stringify(plugin('s.e.catalogo'))) as unknown, messages: { es: { 'auth.login': 'x' }, en: { 'auth.login': 'x' } } }],
      }),
    ).toThrow();
  });

  it('listeners run only while their plugin is active', async () => {
    const t = await boot();
    heard.length = 0;
    await t.app.events.emit('pedido.pagado', { id: 1 });
    expect(heard).toEqual([]);
    await t.app.make(pluginsToken).activate('s.e.catalogo');
    await t.app.events.emit('pedido.pagado', { id: 2 });
    expect(heard).toEqual([{ id: 2 }]);
  });

  it('the public route says which plugins are on, nothing else', async () => {
    const t = await boot();
    await t.app.make(pluginsToken).activate('s.e.catalogo');
    const res = await t.request('/api/plugins/active');
    await assertStatus(res, 200);
    await assertJsonPath(res, 'data.ids', ['s.e.catalogo']);
  });

  it('administration: forbidden without authorize, then list, activate, configure, deactivate', async () => {
    const t = await boot();
    await assertStatus(await t.request('/api/plugins'), 403);
    await assertStatus(await t.request('/api/plugins/s.e.catalogo/activate', { method: 'POST' }), 403);

    const list = await t.request('/api/plugins', asAdmin);
    await assertStatus(list, 200);
    await assertJsonPath(list, 'data.0.id', 's.e.catalogo');

    await assertStatus(await t.request('/api/plugins/s.e.pedidos/activate', { method: 'POST', ...asAdmin }), 409);
    await assertStatus(await t.request('/api/plugins/s.e.catalogo/activate', { method: 'POST', ...asAdmin }), 200);
    await assertStatus(await t.request('/api/plugins/s.e.pedidos/activate', { method: 'POST', ...asAdmin }), 200);
    await assertStatus(await t.request('/api/plugins/s.e.catalogo/deactivate', { method: 'POST', ...asAdmin }), 409);

    await assertStatus(await t.request('/api/plugins/s.e.catalogo/settings', { method: 'PUT', json: {}, ...asAdmin }), 422);
    const saved = await t.request('/api/plugins/s.e.catalogo/settings', { method: 'PUT', json: { token: 'abc' }, ...asAdmin });
    await assertStatus(saved, 200);
    await assertJsonPath(saved, 'data.secrets.token', true);
    expect(await saved.text()).not.toContain('abc');
    const shown = await t.request('/api/plugins/s.e.catalogo/settings', asAdmin);
    await assertJsonPath(shown, 'data.secrets.token', true);
    expect(await t.app.make(pluginsToken).secret('s.e.catalogo', 'token')).toBe('abc');

    await assertStatus(await t.request('/api/plugins/s.e.pedidos/deactivate', { method: 'POST', ...asAdmin }), 200);
    await assertStatus(await t.request('/api/plugins/s.e.nada/activate', { method: 'POST', ...asAdmin }), 404);
  });

  it('without authorize there are no admin routes, and the prefix is the app’s', async () => {
    const t = await boot(false);
    await assertStatus(await t.request('/plugins/active'), 200);
    await assertStatus(await t.request('/plugins'), 404);
    await assertStatus(await t.request('/api/plugins/active'), 404);
  });

  it('secrets need APP_KEY and plugins need the database', async () => {
    const set = makeSet();
    const t = await createTestApp({ kernel: kernel(set, true), migrations: set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'short' } });
    await expect(t.app.make(pluginsToken).configure('s.e.catalogo', { token: 'x' })).rejects.toMatchObject({ messageKey: 'plugins.errors.app_key_missing' });
    const bare = createApplication({ env: {}, providers: [pluginsProvider({ set })] });
    await bare.boot();
    expect(() => bare.make(pluginsToken)).toThrow('plugins.errors.database_missing');
  });

  it("binds the action runner's plugin gate, so doors A and B never run an off plugin's action (SB·6b)", async () => {
    const { actionActiveToken } = await import('@solobrand/actions');
    const { pluginActionActive } = await import('./actions.js');
    const bare = createApplication({ env: {}, providers: [pluginsProvider({ set: makeSet() })] });
    await bare.boot();
    expect(bare.make(actionActiveToken)).toBe(pluginActionActive);
  });
});

describe('pluginsProvider: a plugin’s routes are born signed-in (P24-249)', () => {
  it('outside /api/public and /api/buyer every route needs a session; publicRoutes is the explicit exception', async () => {
    const t = await boot();
    // Inactive: still a 404 before anything asks for a session.
    await assertStatus(await t.request('/api/catalogo'), 404);
    await t.app.make(pluginsToken).activate('s.e.catalogo');
    for (const path of ['/api/catalogo', '/api/catalogo-admin', '/catalogo-items']) {
      await assertStatus(await t.request(path), 401);
      await assertStatus(await t.request(path, signedIn), 200);
    }
    await assertStatus(await t.request('/api/catalogo/import', { method: 'POST' }), 401);
    await assertStatus(await t.request('/api/public/catalogo'), 200);
    await assertStatus(await t.request('/api/buyer/catalogo'), 200);
    await assertStatus(await t.request('/webhooks/catalogo', { method: 'POST' }), 200);
  });

  it('a route that asks for auth itself is not checked twice', async () => {
    const t = await boot();
    await t.app.make(pluginsToken).activate('s.e.catalogo');
    authRuns = 0;
    await assertStatus(await t.request('/api/catalogo/import', { method: 'POST', ...signedIn }), 200);
    expect(authRuns).toBe(1);
  });
});
