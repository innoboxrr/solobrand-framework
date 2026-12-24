/** P24-127: a plugin's scheduled tasks, run by the app's cron only when due and only while active. */
import { SCHEDULE_TICK, type ScheduleTick } from '@solobrand/actions';
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, respond, type Middleware } from '@solobrand/http';
import { createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { defineAppPlugin, definePlugins, type PluginSet } from './compose.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { plugin } from './resolve.test.js';
import { checkScheduled, isDue, type PluginTask } from './scheduled.js';
import { runPluginTasks } from './tasks.js';

const databaseProvider: ServiceProvider = {
  name: 'test.database',
  register(app) {
    app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database));
  },
};

const at = (iso: string): number => Date.parse(iso);
const FIVE = '*/5 * * * *';
const DAILY = '17 3 * * *';

describe('isDue', () => {
  it('every_5_minutes on every 5-minute tick, hourly on the first of the hour, daily only on the daily cron', () => {
    expect(isDue('every_5_minutes', { cron: FIVE, scheduledTime: at('2026-12-08T10:35:00Z') })).toBe(true);
    expect(isDue('hourly', { cron: FIVE, scheduledTime: at('2026-12-08T10:35:00Z') })).toBe(false);
    expect(isDue('hourly', { cron: FIVE, scheduledTime: at('2026-12-08T10:00:00Z') })).toBe(true);
    expect(isDue('hourly', { cron: FIVE, scheduledTime: at('2026-12-08T10:04:59Z') })).toBe(true);
    expect(isDue('daily', { cron: FIVE, scheduledTime: at('2026-12-08T03:15:00Z') })).toBe(false);
    expect(isDue('daily', { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') })).toBe(true);
    // The daily cron is its own invocation: the others already ran on the 5-minute one.
    expect(isDue('every_5_minutes', { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') })).toBe(false);
    expect(isDue('daily', { cron: '0 4 * * *', scheduledTime: 0 }, '0 4 * * *')).toBe(true);
  });
});

describe('checkScheduled (the composition refuses a bad task)', () => {
  const run = (): void => {};
  it('kebab-case names, a known frequency, a function, no duplicates', () => {
    expect(checkScheduled('a.b.c', undefined)).toEqual([]);
    expect(checkScheduled('a.b.c', [{ name: 'abandoned-carts', every: 'hourly', run }])).toEqual([]);
    expect(checkScheduled('a.b.c', 'nope').map((i) => i.key)).toEqual(['plugins.compose.scheduled_invalid']);
    expect(checkScheduled('a.b.c', [{ name: 'Bad Name', every: 'hourly', run }, { name: 'x', every: 'weekly', run }, { name: 'y', every: 'daily' }]).map((i) => i.path)).toEqual(['a.b.c.scheduled.0', 'a.b.c.scheduled.1', 'a.b.c.scheduled.2']);
    expect(checkScheduled('a.b.c', [{ name: 'x', every: 'daily', run }, { name: 'x', every: 'hourly', run }]).map((i) => i.key)).toEqual(['plugins.compose.scheduled_duplicate']);
  });
  it('definePlugins fails on a bad task', () => {
    expect(() =>
      definePlugins({
        context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.4' },
        plugins: [{ manifest: JSON.parse(JSON.stringify(plugin('s.e.cart'))) as unknown, app: defineAppPlugin({ scheduled: [{ name: 'x', every: 'weekly' as never, run: () => {} }] }) }],
      }),
    ).toThrow();
  });
});

describe('runPluginTasks', () => {
  const calls: string[] = [];
  const task = (name: string, every: PluginTask['every'], fail = false): PluginTask => ({
    name,
    every,
    run: async (app: Application, when: Date) => {
      calls.push(`${name}@${when.toISOString()}:${app.booted}`);
      if (fail) throw new Error('boom');
    },
  });
  function makeSet(): PluginSet {
    return definePlugins({
      context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.4' },
      plugins: [
        { manifest: JSON.parse(JSON.stringify(plugin('s.e.cart'))) as unknown, app: defineAppPlugin({ scheduled: [task('abandoned-carts', 'hourly'), task('flaky', 'every_5_minutes', true), task('tick', 'every_5_minutes')] }) },
        { manifest: JSON.parse(JSON.stringify(plugin('s.e.stock'))) as unknown, app: defineAppPlugin({ scheduled: [task('low-stock', 'daily')] }) },
      ],
    });
  }
  async function boot() {
    const set = makeSet();
    const logged: unknown[] = [];
    const t = await createTestApp({
      kernel: (env) => {
        const app = createApplication({ env, providers: [databaseProvider, pluginsProvider({ set })] });
        const error = app.logger.error.bind(app.logger);
        app.logger.error = (msg: string, ctx?: Record<string, unknown>) => {
          logged.push([msg, ctx]);
          error(msg, ctx);
        };
        return { kernel: createKernel({ app, routes: () => {} }), app };
      },
      migrations: set.migrations,
      env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) },
    });
    return { t, set, logged };
  }

  it('runs only the due tasks of active plugins, in order; a throw is logged and the rest go on', async () => {
    const { t, set, logged } = await boot();
    await t.app.make(pluginsToken).activate('s.e.cart');
    calls.length = 0;
    const r = await runPluginTasks(t.app, set, { cron: FIVE, scheduledTime: at('2026-12-08T10:00:00Z') });
    expect(r).toEqual({ ran: ['s.e.cart:abandoned-carts', 's.e.cart:tick'], inactive: [], failed: ['s.e.cart:flaky'] });
    expect(calls).toEqual(['abandoned-carts@2026-12-08T10:00:00.000Z:true', 'flaky@2026-12-08T10:00:00.000Z:true', 'tick@2026-12-08T10:00:00.000Z:true']);
    expect(logged).toContainEqual(['plugins.task_failed', { task: 's.e.cart:flaky', error: 'boom' }]);

    // The daily cron: only the daily task, and its plugin is inactive.
    calls.length = 0;
    const daily = await runPluginTasks(t.app, set, { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') });
    expect(daily).toEqual({ ran: [], inactive: ['s.e.stock:low-stock'], failed: [] });
    expect(calls).toEqual([]);
    await t.app.make(pluginsToken).activate('s.e.stock');
    expect((await runPluginTasks(t.app, set, { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') })).ran).toEqual(['s.e.stock:low-stock']);
  });

  it('a plugin whose middleware the app lost runs no task and hears no tick, nor one that requires it; the others do; a kernel that cannot be built: nothing runs', async () => {
    const heard: string[] = [];
    const hears = (id: string) => ({ [SCHEDULE_TICK]: (() => void heard.push(id)) as never });
    const manifest = (id: string, patch: Record<string, unknown> = {}): unknown => JSON.parse(JSON.stringify(plugin(id, { events: { emits: [], listens: [] }, ...patch }))) as unknown;
    let middleware: Record<string, Middleware> = {};
    let broken = false;
    const set: PluginSet = definePlugins({
      context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.4' },
      kernel: async (env) => kernelOf(env).kernel,
      plugins: [
        { manifest: manifest('s.e.cart'), app: defineAppPlugin({ routes: (r) => void r.get('/api/public/cart', () => respond({})).middleware('cart'), scheduled: [task('cart', 'hourly')], listeners: hears('cart') }) },
        { manifest: manifest('s.e.orders', { requires: { 's.e.cart': '^1' } }), app: defineAppPlugin({ scheduled: [task('orders', 'hourly')], listeners: hears('orders') }) },
        { manifest: manifest('s.e.stock'), app: defineAppPlugin({ scheduled: [task('stock', 'hourly')], listeners: hears('stock') }) },
      ],
    });
    const kernelOf = (env: Record<string, unknown>) => {
      const app = createApplication({ env, providers: [databaseProvider, pluginsProvider({ set })] });
      return { kernel: createKernel({ app, routes: (r) => void (broken && r.get('/x', () => respond({})).middleware('ghost')), middleware }), app };
    };
    const t = await createTestApp({ kernel: kernelOf, migrations: set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
    for (const id of ['s.e.cart', 's.e.orders', 's.e.stock']) await t.db.execute("insert into _plugin_states (plugin_id, version, active, settings) values (?, '1.0.0', 1, '{}')", [id]);
    // The cron's own app, with no kernel of its own, as src/worker.ts makes it.
    const tick = () => {
      heard.length = 0;
      return runPluginTasks(createApplication({ env: t.app.env, providers: [databaseProvider, pluginsProvider({ set })] }), set, { cron: FIVE, scheduledTime: at('2026-12-08T10:00:00Z') });
    };
    expect(await tick()).toEqual({ ran: ['s.e.stock:stock'], inactive: ['s.e.cart:cart', 's.e.orders:orders'], failed: [] });
    expect(heard).toEqual(['stock']);
    middleware = { cart: async (_c, next) => next() };
    expect([...(await tick()).ran].sort()).toEqual(['s.e.cart:cart', 's.e.orders:orders', 's.e.stock:stock']);
    expect([...heard].sort()).toEqual(['cart', 'orders', 'stock']);
    broken = true;
    expect([...(await tick()).failed].sort()).toEqual(['s.e.cart:cart', 's.e.orders:orders', 's.e.stock:stock']);
    expect(heard).toEqual([]);
  });

  it('a composition with no kernel to ask: the plugins that need something of the app, and those that require them, are off, and it is logged', async () => {
    const m = (id: string, patch: Record<string, unknown> = {}): unknown => JSON.parse(JSON.stringify(plugin(id, patch))) as unknown;
    const set: PluginSet = definePlugins({
      context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.18' },
      plugins: [
        { manifest: m('s.e.cart'), app: defineAppPlugin({ routes: (r) => r.group({ prefix: '/api/public/cart', middleware: ['cart'] }, (g) => void g.get('/', () => respond({}))), scheduled: [task('cart', 'hourly')] }) },
        { manifest: m('s.e.login'), app: defineAppPlugin({ routes: (r) => void r.post('/api/public/login', () => respond({})).name('x').throttle('login'), scheduled: [task('login', 'hourly')] }) },
        { manifest: m('s.e.orders', { requires: { 's.e.cart': '^1' } }), app: defineAppPlugin({ scheduled: [task('orders', 'hourly')] }) },
        { manifest: m('s.e.stock', { framework: '^0.2.18', limits: { own: [{ max: 5, perSeconds: 60 }] } }), app: defineAppPlugin({ routes: (r) => void r.get('/api/stock', () => respond({})).middleware('auth', 'scope:stock:read', 'limit:own'), scheduled: [task('stock', 'hourly')] }) },
      ],
    });
    const make = (env: Record<string, unknown>) => createApplication({ env, providers: [databaseProvider, pluginsProvider({ set })] });
    const t = await createTestApp({ kernel: (env) => { const app = make(env); return { kernel: createKernel({ app, routes: () => {}, middleware: { cart: async (_c, next) => next() } }), app }; }, migrations: set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
    for (const id of set.entries.keys()) await t.db.execute("insert into _plugin_states (plugin_id, version, active, settings) values (?, '1.0.0', 1, '{}')", [id]);
    const cron = make(t.app.env);
    const logged: unknown[] = [];
    cron.logger.error = (message: string, context?: Record<string, unknown>) => void logged.push([message, context]);
    const r = await runPluginTasks(cron, set, { cron: FIVE, scheduledTime: at('2026-12-08T10:00:00Z') });
    expect(r.ran).toEqual(['s.e.stock:stock']);
    expect([...r.inactive].sort()).toEqual(['s.e.cart:cart', 's.e.login:login', 's.e.orders:orders']);
    expect(logged).toEqual([['plugins.tasks_unknown', { plugin: 's.e.cart', unknown: 'cart' }], ['plugins.tasks_unknown', { plugin: 's.e.login', unknown: 'login' }]]);
  });

  it('the daily cron deletes the counters whose window is over, and only it; a plugin\'s limit still counting is kept', async () => {
    const { t, set, logged } = await boot();
    const row = (key: string, ago: number) => t.db.execute('insert into sb_rate_limits (key, window_start, count) values (?, ?, 9)', [key, t.app.clock.now().getTime() - ago]);
    const left = async () => (await t.db.select<{ key: string }>('select key from sb_rate_limits order by key')).map((r) => r.key);
    await t.db.execute('create table sb_rate_limits (key text primary key not null, window_start integer not null, count integer not null)');
    await row('rl|plugin%3As.e.cart%2Fcart|0|5%2F60|default|ip%3A1', 3_600_000);
    await row('rl|plugin%3As.e.cart%2Fcart|1|50%2F86400|default|ip%3A1', 3_600_000);
    await runPluginTasks(t.app, set, { cron: FIVE, scheduledTime: at('2026-12-08T10:00:00Z') });
    expect(await left()).toHaveLength(2);
    await runPluginTasks(t.app, set, { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') });
    expect(await left()).toEqual(['rl|plugin%3As.e.cart%2Fcart|1|50%2F86400|default|ip%3A1']);
    // It never stops the rest of the cron.
    await t.app.make(pluginsToken).activate('s.e.stock');
    await t.db.execute('drop table sb_rate_limits');
    await t.db.execute('create table sb_rate_limits (other text)');
    logged.length = 0;
    expect((await runPluginTasks(t.app, set, { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') })).ran).toEqual(['s.e.stock:low-stock']);
    expect(logged.map((l) => (l as unknown[])[0])).toEqual(['plugins.rate_limits_purge_failed']);
  });

  it('nothing due: nothing runs; no plugin registry: every due task counts as failed, never thrown; the app is told of every tick (its automations listen)', async () => {
    const set = makeSet();
    const app = createApplication({ env: {}, providers: [] });
    const ticks: ScheduleTick[] = [];
    app.events.on<ScheduleTick>(SCHEDULE_TICK, (t) => void ticks.push(t));
    // With another daily cron, 03:17 is a 5-minute tick past the hour: only the 5-minute tasks would be due.
    const stockOnly = { ...set, entries: new Map([...set.entries].filter(([id]) => id === 's.e.stock')) };
    expect(await runPluginTasks(app, stockOnly, { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') }, { dailyCron: '0 0 * * *' })).toEqual({ ran: [], inactive: [], failed: [] });
    expect(ticks).toEqual([{ at: new Date('2026-12-08T03:17:00Z'), daily: false }]);
    const r = await runPluginTasks(app, set, { cron: FIVE, scheduledTime: at('2026-12-08T10:10:00Z') });
    expect(r.failed).toEqual(['s.e.cart:flaky', 's.e.cart:tick']);
    await runPluginTasks(app, stockOnly, { cron: DAILY, scheduledTime: at('2026-12-08T03:17:00Z') });
    expect(ticks.map((t) => t.daily)).toEqual([false, false, true]);
  });

  it('a tick with nothing to do costs one question to D1: the app does not boot; it does when there is something, on the daily cron, or when D1 cannot say', async () => {
    const idle = { ...makeSet(), entries: new Map() };
    const tick = async (first: () => Promise<unknown>, cron = FIVE): Promise<[boolean, number, number]> => {
      let asked = 0;
      let told = 0;
      const app = createApplication({ env: { DB: { prepare: () => ({ bind: () => ({ first: () => (asked++, first()) }) }) } } });
      app.events.on(SCHEDULE_TICK, () => void told++);
      await runPluginTasks(app, idle, { cron, scheduledTime: at('2026-12-08T10:10:00Z') });
      return [app.booted, told, asked];
    };
    expect(await tick(async () => null)).toEqual([false, 0, 1]);
    // An app that never made an automation has no tables.
    expect(await tick(() => Promise.reject(new Error('D1_ERROR: no such table: sb_automations: SQLITE_ERROR')))).toEqual([false, 0, 1]);
    expect(await tick(async () => ({ due: 1 }))).toEqual([true, 1, 1]);
    expect(await tick(() => Promise.reject(new Error('D1_ERROR: internal error')))).toEqual([true, 1, 1]);
    expect(await tick(async () => null, DAILY)).toEqual([true, 1, 0]);
  });

  it('an app that does not boot: nothing is thrown, and nobody is told', async () => {
    const app = createApplication({ env: {}, providers: [{ name: 'broken', register() {}, boot: () => Promise.reject(new Error('no')) }] });
    const ticks: unknown[] = [];
    app.events.on(SCHEDULE_TICK, (t) => void ticks.push(t));
    expect(await runPluginTasks(app, { ...makeSet(), entries: new Map() }, { cron: FIVE, scheduledTime: 0 })).toEqual({ ran: [], inactive: [], failed: [] });
    expect(ticks).toEqual([]);
  });
});
