/** P24-317: within one request the plugins' states are read once, by everything; between requests, nothing is kept. */
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, respond, type HttpContext, type Kernel, type Router } from '@solobrand/http';
import { createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { defineAppPlugin, definePlugins, type PluginSet } from './compose.js';
import { contractsToken, defineContract, provide } from './contracts.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { plugin } from './resolve.test.js';
import { runPluginTasks } from './tasks.js';

const STOCK = 's.e.stock';
const SHOP = 's.e.shop';
const stock = defineContract<{ level(): number }>('demo.stock', '1.0.0');
const m = (id: string, patch: Record<string, unknown> = {}): unknown => JSON.parse(JSON.stringify(plugin(id, { framework: '^0.2.1', ...patch }))) as unknown;
const TICK = { cron: '*/5 * * * *', scheduledTime: Date.parse('2026-12-08T10:00:00Z') };
const peek = { label: { es: 'x', en: 'x' }, description: { es: 'x', en: 'x' }, kind: 'read', who: { public: true }, risk: 'safe', undone_by: 'nothing', surfaces: ['ui'], route: 'GET /api/public/shop/peek' };

/** `during`: what happens in the middle of a sale, after its route was let in. */
async function boot() {
  const heard: string[] = [];
  const hooks: { during: (ctx: HttpContext) => Promise<void>; tick: () => Promise<void> } = { during: async () => {}, tick: async () => {} };
  const set: PluginSet = definePlugins({
    context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.18' },
    plugins: [
      {
        manifest: m(STOCK, { provides: { 'demo.stock': '1.0.0' }, events: { emits: [], listens: ['shop.sold', 'shop.told'] }, settings: { low: 'integer' } }),
        app: defineAppPlugin({
          provides: [provide(stock, { level: () => 7 })],
          listeners: {
            // It tells the next one from the app it was handed, as sb-app-9's orders do.
            'shop.sold': (async (_e: unknown, app: Application) => (heard.push(`sold:${(await app.make(contractsToken).implementations(stock)).length}`), app.events.emit('shop.told', {}))) as never,
            'shop.told': (async (_e: unknown, app: Application) => void heard.push(`told:${String(await app.make(pluginsToken).setting(STOCK, 'low'))}`)) as never,
          },
          scheduled: [{ name: 'count', every: 'every_5_minutes', run: async (app) => (await hooks.tick(), void heard.push(`count:${String(await app.make(pluginsToken).isActive(STOCK))}`)) }],
        }),
      },
      {
        manifest: m(SHOP, { events: { emits: ['shop.sold'], listens: [] }, actions: { 'shop.peek_shelf': peek } }),
        app: defineAppPlugin({
          routes: (r: Router) =>
            void r.post('/api/public/shop/sell', async (ctx) => {
              await hooks.during(ctx);
              const levels = (await ctx.container.make(contractsToken).implementations(stock)).length;
              const again = (await ctx.app.make(contractsToken).implementations(stock)).length;
              await ctx.app.events.emit('shop.sold', {});
              return respond({ levels, again, stock: await ctx.container.make(pluginsToken).isActive(STOCK), low: await ctx.container.make(pluginsToken).setting(STOCK, 'low') });
            }),
          actions: { 'shop.peek_shelf': { handle: async () => ({}) } },
        }),
      },
    ],
  });
  const database: ServiceProvider = { name: 'test.database', register: (app) => void app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database)) };
  let app: Application | null = null;
  const kernel = (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
    app = createApplication({ env, providers: [database, pluginsProvider({ set })] });
    return { kernel: createKernel({ app, routes: () => {}, middleware: { auth: async () => new Response(null, { status: 401 }) } }), app };
  };
  const t = await createTestApp({ kernel, migrations: set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
  // Another isolate's hand: the row, behind this app's back.
  const turn = (id: string, on: boolean, settings = '{"low":3}') =>
    t.db.execute("insert into _plugin_states (plugin_id, version, active, settings) values (?, '1.0.0', ?, ?) on conflict(plugin_id) do update set active = excluded.active, settings = excluded.settings", [id, on ? 1 : 0, settings]);
  await turn(STOCK, true);
  await turn(SHOP, true);
  // How many times D1 is asked for the states, and a way to make it fail.
  const db = t.app.env['DB'] as { prepare(sql: string): unknown };
  const prepare = db.prepare.bind(db);
  const d1: { asked: number; fail: boolean; onWrite: () => void } = { asked: 0, fail: false, onWrite: () => {} };
  db.prepare = (sql: string) => {
    if (/^\s*insert into _plugin_states/i.test(sql)) d1.onWrite();
    if (/^select .*_plugin_states/i.test(sql)) {
      d1.asked++;
      if (d1.fail) throw new Error('D1_ERROR');
    }
    return prepare(sql);
  };
  const sell = async () => {
    heard.length = 0;
    const res = await t.request('/api/public/shop/sell', { method: 'POST', json: {} });
    return { status: res.status, data: res.status === 200 ? ((await res.json()) as { data: unknown }).data : null, heard: [...heard] };
  };
  return { t, app: app as unknown as Application, set, turn, d1, sell, hooks, heard };
}
const SOLD = { status: 200, data: { levels: 1, again: 1, stock: true, low: 3 }, heard: ['sold:1', 'told:3'] };
const OFF = { status: 200, data: { levels: 0, again: 0, stock: false, low: 3 }, heard: [] };

describe('the plugins\' states, once per request', () => {
  it('a sale through the route, its contracts, its settings and the listeners of its listeners asks D1 once; an action too', async () => {
    const b = await boot();
    expect(await b.sell()).toEqual(SOLD);
    expect(b.d1.asked).toBe(1);
    expect(await b.sell()).toEqual(SOLD);
    expect(b.d1.asked).toBe(2);
    b.d1.asked = 0;
    expect((await b.t.request('/api/public/shop/peek')).status).toBe(200);
    expect(b.d1.asked).toBe(1);
  });

  it('what another isolate changes between two requests is seen by the next one, off, on and in its settings', async () => {
    const b = await boot();
    expect(await b.sell()).toEqual(SOLD);
    await b.turn(STOCK, false);
    expect(await b.sell()).toEqual(OFF);
    await b.turn(STOCK, true, '{"low":9}');
    expect(await b.sell()).toEqual({ status: 200, data: { levels: 1, again: 1, stock: true, low: 9 }, heard: ['sold:1', 'told:9'] });
    await b.turn(SHOP, false);
    expect((await b.sell()).status).toBe(404);
    expect((await b.t.request('/api/public/shop/peek')).status).toBe(404);
  });

  it('changed by another in the middle of a request: all of that request sees one state, and the next one the new', async () => {
    const b = await boot();
    b.hooks.during = async () => void (await b.turn(STOCK, false));
    expect(await b.sell()).toEqual(SOLD);
    b.hooks.during = async () => {};
    expect(await b.sell()).toEqual(OFF);
  });

  it('two requests at once do not share theirs', async () => {
    const b = await boot();
    let entered = (): void => {};
    const inside = new Promise<void>((r) => (entered = r));
    let go = (): void => {};
    const gate = new Promise<void>((r) => (go = r));
    b.hooks.during = async () => (entered(), gate);
    const first = b.t.request('/api/public/shop/sell', { method: 'POST', json: {} });
    await inside;
    await b.turn(STOCK, false);
    b.hooks.during = async () => {};
    const second = await b.t.request('/api/public/shop/sell', { method: 'POST', json: {} });
    go();
    const stockOf = async (r: Response) => ((await r.json()) as { data: { stock: boolean } }).data.stock;
    expect([await stockOf(second), await stockOf(await first)]).toEqual([false, true]);
  });

  it('what the request itself changes, it sees; and it never writes back what it had read before', async () => {
    const b = await boot();
    b.hooks.during = (ctx) => ctx.container.make(pluginsToken).deactivate(STOCK);
    expect(await b.sell()).toEqual(OFF);
    b.hooks.during = async (ctx) => {
      await b.turn(SHOP, true, '{}');
      await ctx.container.make(pluginsToken).activate(STOCK);
      await ctx.container.make(pluginsToken).configure(STOCK, { low: 5 });
    };
    expect(await b.sell()).toEqual({ status: 200, data: { levels: 1, again: 1, stock: true, low: 5 }, heard: ['sold:1', 'told:5'] });
    // Another isolate turns it off after this request read it on: saving a setting leaves it off.
    b.hooks.during = async (ctx) => {
      await b.turn(STOCK, false);
      await ctx.container.make(pluginsToken).configure(STOCK, { low: 6 });
    };
    expect(await b.sell()).toMatchObject({ data: { stock: false, low: 6 } });
    // And one it needs, turned off meanwhile, is not taken for on.
    b.hooks.during = async (ctx) => {
      await b.turn(STOCK, true, '{"low":1}');
      await ctx.container.make(pluginsToken).activate(STOCK);
    };
    expect(await b.sell()).toMatchObject({ data: { stock: true, low: 1 } });
  });

  it('a read under way while the request changes something is not kept: it could be from before', async () => {
    const b = await boot();
    let before: Promise<boolean> = Promise.resolve(false);
    b.hooks.during = async (ctx) => {
      const registry = ctx.container.make(pluginsToken);
      b.d1.onWrite = () => void (before = registry.isActive(STOCK));
      await registry.deactivate(STOCK);
      b.d1.onWrite = () => {};
      expect(await before).toBe(true);
    };
    expect(await b.sell()).toEqual(OFF);
  });

  it('a failure is no answer: the same request asks again', async () => {
    const b = await boot();
    b.hooks.during = async (ctx) => {
      // The route's gate has read them: change something so that they are read again, and fail that time.
      await ctx.container.make(pluginsToken).configure(STOCK, { low: 3 });
      b.d1.fail = true;
      await expect(ctx.container.make(pluginsToken).isActive(STOCK)).rejects.toThrow();
      b.d1.fail = false;
    };
    expect(await b.sell()).toEqual(SOLD);
  });

  it('outside a request nothing is remembered: the application\'s own registry and contracts ask every time', async () => {
    const b = await boot();
    const registry = b.app.make(pluginsToken);
    const contracts = b.app.make(contractsToken);
    expect([await registry.isActive(STOCK), (await contracts.implementations(stock)).length]).toEqual([true, 1]);
    await b.turn(STOCK, false);
    expect([await registry.isActive(STOCK), (await contracts.implementations(stock)).length]).toEqual([false, 0]);
    // Nor in a scope nobody said is a request.
    const scope = b.app.scope();
    expect(await scope.make(pluginsToken).isActive(STOCK)).toBe(false);
    await b.turn(STOCK, true);
    expect(await scope.make(pluginsToken).isActive(STOCK)).toBe(true);
  });

  it('a tick of the cron sees one state from beginning to end, and the next tick, on the same app, the new one', async () => {
    const b = await boot();
    b.hooks.tick = async () => void (await b.turn(STOCK, false));
    b.d1.asked = 0;
    expect((await runPluginTasks(b.app, b.set, TICK)).ran).toEqual([`${STOCK}:count`]);
    expect(b.heard).toEqual(['count:true']);
    expect(b.d1.asked).toBe(1);
    expect((await runPluginTasks(b.app, b.set, TICK)).inactive).toEqual([`${STOCK}:count`]);
  });
});
