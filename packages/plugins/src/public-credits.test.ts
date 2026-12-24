/** P24-331: a visitor spends the owner's credits only through `public_credits`, and never past its cap. */
import { createActionRunner, declarationProblems, d1PublicCreditGate, defineAction, PUBLIC_CREDITS_REACHED, PUBLIC_DAILY_MAX, pruneActionTables, requestRunnerOptions, setCreditCap, type ActionSpec, type ActionSurface, type PublicCreditsReached } from '@solobrand/actions';
import { AppError, createApplication, err, fakeClock, ok, type Result, type ServiceProvider } from '@solobrand/core';
import { createDatabase, createMigrator, createSchema, dbTokens, type Migration } from '@solobrand/db';
import { createKernel, type HttpContext, type Middleware } from '@solobrand/http';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import { createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { createSqliteD1 } from '../../testing/src/sqlite-d1.js';
import { defineAppPlugin, definePlugins, pluginAction, type PluginActionHandler } from './compose.js';
import { parsePluginManifest, type PluginManifest } from './manifest.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { continuePublicCredits } from './public-credits.js';
import { createPluginStatesTable } from './registry.js';
import { plugin } from './resolve.test.js';
import { pluginServices } from './services.js';

const ID = 'solobrand.ecommerce.ai-search';
const FIND = 'ai_search.find_products';
const PATH = '/api/public/ai-search';
const spec: ActionSpec = {
  label: { es: 'Buscar con IA', en: 'Search with AI' },
  kind: 'read',
  input: { query: 'string|max:200' },
  output: { reply: 'string|nullable', why: 'string' },
  who: { public: true },
  risk: 'safe',
  undone_by: 'nothing',
  credits: 'metered',
  services: ['ai.search'],
  surfaces: ['ui'],
  route: `POST ${PATH}`,
  middleware: ['limit:search'],
  public_credits: { daily: 15, per_run: 5 },
};
const manifest = (actions: Record<string, ActionSpec> = { [FIND]: spec }, patch: Partial<PluginManifest> = {}): PluginManifest =>
  plugin(ID, { framework: '^0.2.19', services: ['ai.search'], limits: { search: [{ max: 60, perSeconds: 60 }] }, actions, ...patch });
const json = (m: unknown): unknown => JSON.parse(JSON.stringify(m)) as unknown;

type Ask = (service: string, input: Readonly<Record<string, unknown>>) => Promise<Result<unknown>>;

/** The plugin's code as its author would write it: `paid` asks, `handle` always answers. */
const search = (extra: Partial<PluginActionHandler> = {}): PluginActionHandler =>
  pluginAction({
    paid: async (call, input) => {
      const r = await pluginServices(call.context.container, ID).call<{ reply: string }>('ai.search', { query: input['query'] });
      return r.ok ? { reply: r.value.reply } : null;
    },
    handle: (call) => ({ reply: (call.paid?.data as { reply: string } | null)?.reply ?? null, why: call.paid?.status ?? 'none' }),
    ...extra,
  });

async function store(options: { ask?: Ask; actions?: Record<string, ActionSpec>; code?: Record<string, PluginActionHandler>; daily?: number | null } = {}) {
  const clock = fakeClock(new Date('2026-12-24T10:00:00Z'));
  const asked: { service: string; input: Readonly<Record<string, unknown>> }[] = [];
  const mailed: unknown[] = [];
  const ask = options.ask ?? (async (_s, input) => ok({ reply: `for ${String(input['query'])}`, credits: 5 }));
  const platform = {
    services: { call: async (service: string, input: Readonly<Record<string, unknown>>) => (asked.push({ service, input }), ask(service, input)), wait: async () => ok(null) },
    mail: { send: async (m: unknown) => (mailed.push(m), ok(undefined)) },
    events: { emit: async () => undefined },
  } as unknown as PlatformClient;
  const actions = options.actions ?? { [FIND]: spec };
  const set = definePlugins({ context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.19' }, plugins: [{ manifest: json(manifest(actions)), app: defineAppPlugin({ actions: options.code ?? { [FIND]: search() } }) }] });
  const reached: PublicCreditsReached[] = [];
  const providers: ServiceProvider[] = [
    { name: 'test', register: (app) => { app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database)); app.instance(platformToken, platform); app.events.on(PUBLIC_CREDITS_REACHED, (e) => void reached.push(e as PublicCreditsReached)); } },
    pluginsProvider({ set, authorize: (ctx) => ctx.request.headers.get('x-owner') !== null }),
  ];
  const session: Middleware = async (ctx, next) => {
    if (ctx.request.headers.get('x-user') !== null) ctx.user = { id: 1, email: 'u@example.test', emailVerifiedAt: null, via: 'session', scopes: '*' };
    return next();
  };
  const t = await createTestApp({
    kernel: (env) => {
      const app = createApplication({ env, providers, clock });
      return { kernel: createKernel({ app, routes: () => {}, middleware: { session }, global: ['session'] }), app };
    },
    migrations: set.migrations,
    env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) },
  });
  await t.app.make(pluginsToken).activate(ID);
  const db = t.app.make(dbTokens.database);
  const admin = async (body?: unknown, headers: Record<string, string> = { 'x-owner': '1' }, action = FIND) =>
    t.request(`/api/plugins/${ID}/public-credits${body === undefined ? '' : `/${action}`}`, { method: body === undefined ? 'GET' : 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const state = async () => ((await (await admin()).json()) as { data: { active: boolean; daily: number; dailyMax: number; spentToday: number; refusedToday: number; reachedAt: string | null }[] }).data[0];
  const find = async (query: string, headers: Record<string, string> = {}, path = PATH) => {
    const res = await t.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7', ...headers }, body: JSON.stringify({ query }) });
    const body = (await res.json()) as { data: { reply: string | null; why: string } | null; code?: string };
    return { status: res.status, ...(body.data ?? { reply: null, why: body.code ?? '' }) };
  };
  if (options.daily !== null) expect((await admin({ active: true, daily: options.daily ?? 15 })).status).toBe(200);
  return { t, set, db, clock, asked, mailed, reached, admin, state, find };
}

describe('public_credits in plugin.json', () => {
  const issues = (m: PluginManifest): string[] => {
    const r = parsePluginManifest(json(m));
    return r.ok ? [] : r.issues.map((i) => `${i.key} ${i.path}`);
  };
  const { public_credits: _pc, ...undeclared } = spec;

  it('declared, a public action that spends is accepted; undeclared it is refused as before', () => {
    expect(issues(manifest())).toEqual([]);
    expect(issues(manifest({ [FIND]: undeclared }))).toEqual([`plugins.manifest.action_public_credits actions.${FIND}.credits`]);
  });

  it('needs a limit of its own, declared and tight, and a framework that knows it', () => {
    const at = `plugins.manifest.public_credits_limit actions.${FIND}.middleware`;
    expect(issues(manifest(undefined, { limits: {} }))).toEqual([at]);
    expect(issues(manifest(undefined, { limits: { search: [{ max: 61, perSeconds: 60 }] } }))).toEqual([at]);
    expect(issues(manifest(undefined, { limits: { search: [{ max: 60, perSeconds: 1 }] } }))).toEqual([at]);
    expect(issues(manifest(undefined, { framework: '^0.2.18' }))).toEqual(['plugins.manifest.public_credits_framework framework']);
  });

  const wrong: [string, Partial<Record<keyof ActionSpec, unknown>>, string][] = [
    ['over the fixed daily ceiling', { public_credits: { daily: PUBLIC_DAILY_MAX + 1, per_run: 10 } }, 'credits'],
    ['over the fixed ceiling per run', { public_credits: { daily: 100, per_run: 6 } }, 'credits'],
    ['a run bigger than the day', { public_credits: { daily: 4, per_run: 5 } }, 'credits'],
    ['no per_run', { public_credits: { daily: 5 } }, 'credits'],
    ['an unknown key', { public_credits: { daily: 15, per_run: 5, free: true } }, 'credits'],
    ['for the team too', { who: { public: true, user: true } }, 'who'],
    ['for buyers', { who: { buyer: true } }, 'who'],
    ['a change', { kind: 'change', undone_by: 'ai_search.undo_it' }, 'read'],
    ['a risk to review', { risk: 'review' }, 'read'],
    ['a record', { record: 'Order' }, 'plain'],
    ['an event to the CRM', { events: 'ai.searched' }, 'plain'],
    ['a cookie', { cookies: ['seen'] }, 'plain'],
    ['the MCP', { surfaces: ['ui', 'mcp'] }, 'ui'],
    ['every surface, by leaving it out', { surfaces: undefined }, 'ui'],
    ['a GET', { route: 'GET /api/public/ai-search' }, 'route'],
    ['a route off /api/public', { route: 'POST /api/ai-search' }, 'route'],
    ['a chat with the model', { services: ['ai.chat'] }, 'services'],
    ['one service more', { services: ['ai.search', 'ai.image'] }, 'services'],
    ['no limit', { middleware: ['public-form'] }, 'limit'],
    ['a big body', { body_limit: 16 * 1024 + 1 }, 'body'],
    ['a long text', { input: { query: 'string|max:501' } }, 'input'],
    ['a text without a length', { input: { query: 'string' } }, 'input'],
    ['any json', { input: { query: 'json' } }, 'input'],
    ['an e-mail', { input: { query: 'email' } }, 'input'],
    ['nine fields', { input: Object.fromEntries('abcdefghi'.split('').map((k) => [k, 'integer'])) }, 'input_fields'],
    ['no output', { output: undefined }, 'output_missing'],
    ['an e-mail out', { output: { mail: 'email' } }, 'output'],
    ['a phone out', { output: { tel: 'phone' } }, 'output'],
    ['free json out', { output: { all: 'json' } }, 'output'],
    ['a secret out', { output: { key: 'string|secret' } }, 'output'],
  ];
  it.each(wrong)('refuses %s', (_name, patch, key) => {
    expect(declarationProblems(FIND, json({ ...spec, ...patch })).map((p) => p.key)).toContain(`actions.spec.public_${key}`);
  });

  it('its code has both halves, and only a plugin has it', () => {
    expect(() => defineAction(FIND, spec, { handle: () => null }, { plugin: ID })).toThrow(/go together/);
    expect(() => defineAction(FIND, undeclared, { handle: () => null, paid: () => null }, { plugin: ID })).toThrow(/go together/);
    expect(() => defineAction(FIND, spec, { handle: () => null, paid: () => null })).toThrow(/only a plugin/);
  });
});

describe('the owner turns it on', () => {
  it('is born off: it answers without AI and spends nothing', async () => {
    const s = await store({ daily: null });
    expect(await s.find('velas')).toEqual({ status: 200, reply: null, why: 'off' });
    expect(s.asked).toEqual([]);
    expect(await s.state()).toMatchObject({ active: false, daily: 15, dailyMax: 15, perRun: 5, spentToday: 0 });
  });

  it('shows the most it may cost, in credits and in money, per day and per month', async () => {
    const s = await store({ actions: { [FIND]: { ...spec, public_credits: { daily: 300, per_run: 5 } } }, daily: null });
    expect(await s.state()).toMatchObject({ cost: { currency: 'USD', perCredit: 0.1, day: { credits: 300, money: 30 }, month: { credits: 9300, money: 930 } } });
    await s.admin({ active: true, daily: 25 });
    expect(await s.state()).toMatchObject({ cost: { day: { credits: 25, money: 2.5 }, month: { credits: 775, money: 77.5 } } });
  });

  it('only who administers plugins, naming the daily maximum, never above what is declared', async () => {
    const s = await store({ daily: null });
    expect((await s.admin(undefined, {})).status).toBe(403);
    expect((await s.admin({ active: true, daily: 15 }, {})).status).toBe(403);
    for (const daily of [undefined, 16, 4, 10.5, '15', null]) expect((await s.admin({ active: true, daily })).status, String(daily)).toBe(422);
    expect((await s.admin({ active: true, daily: 15 }, undefined, 'ai_search.other_thing')).status).toBe(404);
    expect(await s.state()).toMatchObject({ active: false });
    expect((await s.admin({ active: true, daily: 10 })).status).toBe(200);
    expect(await s.state()).toMatchObject({ active: true, daily: 10 });
    for (const q of ['a', 'b', 'c']) await s.find(q);
    expect(s.asked.length).toBe(2);
    await s.admin({ active: false });
    expect(await s.find('a')).toEqual({ status: 200, reply: null, why: 'off' }); // not even from memory
  });

  it('an update that declares more does not raise what was accepted; one that declares less lowers it', async () => {
    const s = await store({ actions: { [FIND]: { ...spec, public_credits: { daily: 100, per_run: 5 } } }, daily: 10 });
    for (const q of ['a', 'b', 'c', 'd']) await s.find(q);
    expect(s.asked.length).toBe(2);
    const less = await store({ daily: null });
    await less.state(); // makes the tables
    await less.db.execute('INSERT INTO sb_public_credit_switches (action, active, daily, updated_at) VALUES (?, 1, 5000, 0)', [FIND]);
    expect(await less.state()).toMatchObject({ active: true, daily: 15 });
    for (const q of ['a', 'b', 'c', 'd', 'e']) await less.find(q);
    expect(less.asked.length).toBe(3);
  });
});

describe('the cap', () => {
  it('many at once never pass it; the rest go on without AI, and the owner hears once', async () => {
    const s = await store();
    const answers = await Promise.all(Array.from({ length: 40 }, (_v, i) => s.find(`q${i}`)));
    expect(answers.every((a) => a.status === 200)).toBe(true);
    expect(answers.filter((a) => a.why === 'answered').length).toBe(3);
    expect(answers.filter((a) => a.why === 'capped' && a.reply === null).length).toBe(37);
    expect(s.asked.length).toBe(3);
    expect(await s.state()).toMatchObject({ spentToday: 15, refusedToday: 37, reachedAt: '2026-12-24T10:00:00.000Z' });
    expect(s.reached).toEqual([{ action: FIND, plugin: ID, day: '2026-12-24', cap: 15, by: 'action' }]);
  });

  it('whoever hears it can write to the owner, though the visitor\'s own request can send no mail', async () => {
    const s = await store({ daily: 5 });
    const sent: boolean[] = [];
    s.t.app.events.on(PUBLIC_CREDITS_REACHED, async (_e, app) => void sent.push((await app.make(platformToken).mail.send({ to: 'owner@example.test', subject: 's', text: 't' })).ok));
    await s.find('a');
    await s.find('b');
    expect(sent).toEqual([true]);
    expect(s.mailed.length).toBe(1);
  });

  it('another UTC day starts from zero, with its own notice', async () => {
    const s = await store({ daily: 5 });
    await s.find('a');
    expect((await s.find('b')).why).toBe('capped');
    s.clock.set(new Date('2026-12-24T23:59:59Z'));
    expect((await s.find('b')).why).toBe('capped');
    s.clock.set(new Date('2026-12-25T00:00:00Z'));
    expect((await s.find('b')).why).toBe('answered');
    expect((await s.find('c')).why).toBe('capped');
    expect(s.reached.map((r) => r.day)).toEqual(['2026-12-24', '2026-12-25']);
  });

  it('a run that ends after midnight settles on the day it was held', async () => {
    const s = await store({ ask: async () => (s.clock.set(new Date('2026-12-25T00:00:01Z')), ok({ reply: 'x', credits: 4 })) });
    s.clock.set(new Date('2026-12-24T23:59:59Z'));
    await s.find('a');
    expect(await s.db.select('SELECT day, spent FROM sb_public_credit_days')).toEqual([{ day: '2026-12-24', spent: 4 }]);
  });

  it('every public action of the app shares the fixed ceiling', async () => {
    const big = { ...spec, public_credits: { daily: PUBLIC_DAILY_MAX, per_run: 5 } };
    const OTHER = 'ai_search.find_others';
    const s = await store({ daily: PUBLIC_DAILY_MAX, actions: { [FIND]: big, [OTHER]: { ...big, route: `POST ${PATH}/others` } }, code: { [FIND]: search(), [OTHER]: search() }, ask: async () => ok({ reply: 'x' }) });
    await s.admin({ active: true, daily: PUBLIC_DAILY_MAX }, undefined, OTHER);
    await s.db.execute('INSERT INTO sb_public_credit_days (day, action, spent) VALUES (?, ?, ?)', ['2026-12-24', FIND, PUBLIC_DAILY_MAX - 9]);
    expect((await s.find('a', {}, `${PATH}/others`)).why).toBe('answered');
    expect((await s.find('b', {}, `${PATH}/others`)).why).toBe('capped');
    expect(s.reached).toEqual([{ action: OTHER, plugin: ID, day: '2026-12-24', cap: PUBLIC_DAILY_MAX, by: 'app' }]);
  });

  it('with the database down nothing is spent and the visitor still gets an answer', async () => {
    for (const table of ['sb_public_credit_switches', 'sb_public_credit_days']) {
      const s = await store();
      await s.db.execute(`DROP TABLE ${table}`);
      expect(await s.find('a')).toEqual({ status: 200, reply: null, why: 'unavailable' });
      expect(s.asked).toEqual([]);
    }
  });

  it('the day counts what SoloBrand charged: less gives back, more is added, unknown keeps the hold', async () => {
    const answers: Result<unknown>[] = [ok({ reply: 'x', credits: 2 }), ok({ reply: 'x', credits: 9 }), ok({ reply: 'x' }), ok({ reply: 'x', credits: 0 })];
    const s = await store({ actions: { [FIND]: { ...spec, public_credits: { daily: 100, per_run: 5 } } }, daily: 100, ask: async () => answers.shift() ?? err(new AppError('unavailable')) });
    const spent: (number | undefined)[] = [];
    for (const q of ['a', 'b', 'c', 'd', 'e']) spent.push((await s.find(q), (await s.state())?.spentToday));
    // The last one failed without saying whether it ran: it counts whole.
    expect(spent).toEqual([2, 11, 16, 17, 22]);
  });

  it('a run that costs more than it held is written whole, over the cap too, and the rest of the day goes on without AI', async () => {
    const s = await store({ ask: async () => ok({ reply: 'x', credits: 40 }) });
    expect((await s.find('a')).why).toBe('answered');
    expect(await s.state()).toMatchObject({ spentToday: 40 });
    expect((await s.find('b')).why).toBe('capped');
    expect(s.asked.length).toBe(1);
  });

  it('a call SoloBrand did not run costs nothing; if it is off there, it is not asked again for five minutes', async () => {
    const off = err(new AppError('unavailable', 'platform.unavailable', { params: { detail: 'disabled' } }));
    const s = await store({ ask: async () => off });
    expect((await s.find('a')).why).toBe('unavailable');
    await s.find('b');
    expect(s.asked.length).toBe(1);
    expect(await s.state()).toMatchObject({ spentToday: 0 });
    s.clock.advance(5 * 60_000);
    await s.find('c');
    expect(s.asked.length).toBe(2);
    const busy = await store({ ask: async () => err(new AppError('rate_limited', 'platform.rate_limited')) });
    await busy.find('a');
    await busy.find('b');
    expect(busy.asked.length).toBe(2);
    expect(await busy.state()).toMatchObject({ spentToday: 0 });
  });

  it('the team on its own store and a buyer count the same as a visitor', async () => {
    const s = await store({ daily: 5 });
    expect((await s.find('a', { 'x-user': '1' })).why).toBe('answered');
    expect((await s.find('b', { 'x-user': '1' })).why).toBe('capped');
    expect((await s.find('b')).why).toBe('capped');
  });

  it('turned off while a run is about to start, that run does not spend', async () => {
    const s = await store();
    const db = new Proxy(s.db, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown;
        if (typeof value !== 'function') return value;
        return async (sql: string, ...rest: unknown[]) => {
          if (key === 'execute' && sql.includes('SET spent = spent +')) await s.admin({ active: false });
          return (value as (...a: unknown[]) => unknown).call(target, sql, ...rest);
        };
      },
    });
    const [action] = s.set.actions;
    if (action === undefined) throw new Error('no action');
    const call = { action: action.declaration, locale: 'es', context: { container: s.t.app.scope() } } as unknown as Parameters<ReturnType<typeof d1PublicCreditGate>['answer']>[0];
    let ran = false;
    expect(await d1PublicCreditGate(db, { now: () => s.clock.now() }).answer(call, { query: 'a' }, async () => (ran = true))).toMatchObject({ data: null });
    expect(ran).toBe(false);
  });

  it('its own limit per IP still answers 429 first', async () => {
    const s = await store();
    const all = await Promise.all(Array.from({ length: 62 }, () => s.find('same')));
    expect(all.filter((a) => a.status === 429).length).toBe(2);
    expect((await s.find('same', { 'CF-Connecting-IP': '203.0.113.8' })).status).toBe(200);
  });
});

describe('the same question', () => {
  it('is answered from memory for a day, uncharged, however it is written; never kept as text', async () => {
    const s = await store();
    expect(await s.find('Velas  de lavanda')).toEqual({ status: 200, reply: 'for Velas de lavanda', why: 'answered' });
    expect(await s.find(' velas de LAVANDA ')).toMatchObject({ why: 'remembered', reply: 'for Velas de lavanda' });
    expect(s.asked.length).toBe(1);
    expect(await s.state()).toMatchObject({ spentToday: 5 });
    expect(JSON.stringify(await s.db.select('SELECT action, question FROM sb_public_credit_answers'))).not.toMatch(/lavanda/i);
    // Another language is another question.
    expect((await s.find('velas de lavanda', { 'Accept-Language': 'en' })).why).toBe('answered');
    s.clock.advance(24 * 3_600_000);
    expect((await s.find('velas de lavanda')).why).toBe('answered');
    s.clock.advance(24 * 3_600_000);
    expect(await pruneActionTables(s.db, { now: s.clock.now() })).toMatchObject({ publicCredits: 2 });
  });

  it('a remembered one still answers at the cap; one that failed is not remembered', async () => {
    const s = await store({ daily: 5 });
    await s.find('a');
    expect((await s.find('b')).why).toBe('capped');
    expect((await s.find('a')).why).toBe('remembered');
    let n = 0;
    const flaky = await store({ code: { [FIND]: search({ paid: async (call) => ((await pluginServices(call.context.container, ID).call('ai.search', {})).ok, { reply: 'made up' }) }) }, ask: async () => (n++ === 0 ? err(new AppError('unavailable')) : ok({ reply: 'x' })) });
    await flaky.find('a');
    await flaky.find('a');
    expect(flaky.asked.length).toBe(2);
  });

  it('what is remembered is which products came out: hidden, repriced or off, the store says so at once', async () => {
    const products: Record<string, { price: number; visible: boolean }> = { vela: { price: 100, visible: true } };
    const s = await store({
      ask: async () => ok({ id: 'vela', credits: 5 }),
      code: {
        [FIND]: pluginAction({
          paid: async (call, input) => {
            const r = await pluginServices(call.context.container, ID).call<{ id: string }>('ai.search', { query: input['query'] });
            return r.ok ? { id: r.value.id } : null;
          },
          handle: (call) => {
            const p = products[(call.paid?.data as { id: string } | null)?.id ?? ''];
            return { reply: p?.visible === true ? String(p.price) : null, why: call.paid?.status ?? '' };
          },
        }),
      },
    });
    expect(await s.find('velas')).toMatchObject({ reply: '100', why: 'answered' });
    products['vela'] = { price: 80, visible: true };
    expect(await s.find('velas')).toMatchObject({ reply: '80', why: 'remembered' });
    products['vela'] = { price: 80, visible: false };
    expect(await s.find('velas')).toMatchObject({ reply: null, why: 'remembered' });
    await s.t.app.make(pluginsToken).deactivate(ID);
    expect((await s.find('velas')).status).toBe(404);
  });

  it('reaches the model as plain text, and as short as declared', async () => {
    const s = await store();
    await s.find('ve\u0000las\u202E\u200B\n\nde  sal');
    expect(s.asked[0]?.input).toEqual({ query: 'velas de sal' });
    expect((await s.find('x'.repeat(201))).status).toBe(422);
    expect((await s.find('\u200B')).status).toBe(422);
    expect(s.asked.length).toBe(1);
  });
});

describe('nothing else spends', () => {
  const calling = (container: HttpContext['container'], service = 'ai.search') => container.make(platformToken).services.call(service, { query: 'x' });

  it('handle() cannot call SoloBrand, nor send mail, nor can paid() call twice or another service', async () => {
    const outcomes: Record<string, boolean> = {};
    const s = await store({
      code: {
        [FIND]: search({
          paid: async (call) => {
            const c = call.context.container;
            outcomes['chat'] = (await calling(c, 'ai.chat')).ok;
            const [first, second] = await Promise.all([calling(c), calling(c)]);
            outcomes['first'] = first.ok;
            outcomes['second'] = second.ok;
            outcomes['wait'] = (await c.make(platformToken).services.wait('1')).ok;
            return { reply: 'x' };
          },
          authorize: async (call) => ((outcomes['authorize'] = (await calling(call.context.container)).ok), true),
          handle: async (call) => {
            outcomes['handle'] = (await calling(call.context.container)).ok;
            outcomes['mail'] = (await call.context.container.make(platformToken).mail.send({ to: 'a@example.test', subject: 's', text: 't' })).ok;
            return { reply: null, why: 'x' };
          },
        }),
      },
    });
    await s.find('a');
    expect(outcomes).toEqual({ authorize: false, chat: false, first: true, second: false, wait: false, handle: false, mail: false });
    expect(s.asked.map((a) => a.service)).toEqual(['ai.search']);
    expect(s.mailed).toEqual([]);
  });

  it('a call paid() did not wait for is still counted; one too big is never made', async () => {
    const s = await store({ code: { [FIND]: search({ paid: (call) => void calling(call.context.container) }) }, ask: async () => (await new Promise((r) => setTimeout(r, 5)), ok({ credits: 3 })) });
    await s.find('a');
    expect(await s.state()).toMatchObject({ spentToday: 3 });
    const big = await store({ code: { [FIND]: search({ paid: async (call) => ({ ok: (await call.context.container.make(platformToken).services.call('ai.search', { catalog: 'x'.repeat(70_000) })).ok }) }) } });
    await big.find('a');
    expect(big.asked).toEqual([]);
    expect(await big.state()).toMatchObject({ spentToday: 0 });
  });

  it('paid() that throws is not an error for the visitor', async () => {
    const s = await store({ code: { [FIND]: search({ paid: () => { throw new Error('boom'); } }) } });
    expect(await s.find('a')).toEqual({ status: 200, reply: null, why: 'unavailable' });
    expect(await s.state()).toMatchObject({ spentToday: 0 });
  });

  it('no other surface runs or lists it, even with a cap set or a declaration made by hand', async () => {
    const s = await store();
    await setCreditCap(s.db, FIND, { daily: 100, perCall: 1 });
    const [action] = s.set.actions;
    if (action === undefined) throw new Error('no action');
    const byHand = { ...action, declaration: { ...action.declaration, surfaces: ['ui', 'mcp', 'assistant', 'flow', 'solobrand'] as ActionSurface[] } };
    const ctx = { container: s.t.app.scope(), app: s.t.app, execution: { waitUntil: () => undefined }, user: null } as unknown as HttpContext;
    for (const registered of [action, byHand]) {
      const runner = createActionRunner<HttpContext>({ ...requestRunnerOptions(ctx), active: () => true, actions: [registered] });
      for (const surface of ['mcp', 'assistant', 'flow', 'solobrand'] as const) {
        for (const kind of ['user', 'buyer', 'guest'] as const) {
          const via = surface === 'solobrand' ? ({ kind: 'solobrand', actor: { email: 'a@example.test', role: 'owner' } } as const) : ({ kind: 'app' } as const);
          const principal = { kind, id: kind === 'guest' ? null : 1, scopes: [], via };
          expect((await runner.run(FIND, { query: 'a' }, { principal, surface, context: ctx })).error?.code, `${surface} ${kind}`).toBe('surface_off');
          expect(await runner.available({ principal, surface, context: ctx })).toEqual([]);
        }
      }
    }
    // A runner that brings no gate does not run it on the screen either.
    const { publicCredits: _gate, ...without } = requestRunnerOptions(ctx);
    const guest = { kind: 'guest', id: null, scopes: '*', via: { kind: 'app' } } as const;
    expect((await createActionRunner<HttpContext>({ ...without, active: () => true, actions: [action] }).run(FIND, { query: 'a' }, { principal: guest, surface: 'ui', context: ctx })).error?.code).toBe('credit_cap_missing');
    expect(s.asked).toEqual([]);
  });
});

describe('continuePublicCredits', () => {
  const OLD = "SELECT MIN(40, daily_searches * 5) FROM old_caps LIMIT 1";
  async function migrated(setup: readonly string[]) {
    const db = createDatabase(createSqliteD1());
    const old: Migration = { name: '2026_01_01_000001_old', up: (s) => { s.raw('CREATE TABLE old_caps (daily_searches INTEGER)'); for (const sql of setup) s.raw(sql); }, down: () => undefined };
    const keep: Migration = { name: '2026_12_24_000001_keep', up: (s) => continuePublicCredits(s, ID, FIND, OLD), down: () => undefined };
    await createMigrator(db, [createPluginStatesTable, old, keep]).migrate();
    return db.select('SELECT action, active, daily FROM sb_public_credit_switches');
  }
  const on = (active: number, id = ID): string => `INSERT INTO _plugin_states (plugin_id, version, active, settings) VALUES ('${id}', '0.1.2', ${active}, '{}')`;

  it('a store that had it on stays on with its cap; any other is born off', async () => {
    expect(await migrated([on(1), 'INSERT INTO old_caps VALUES (3)'])).toEqual([{ action: FIND, active: 1, daily: 15 }]);
    expect(await migrated([on(0), 'INSERT INTO old_caps VALUES (3)'])).toEqual([]);
    expect(await migrated([on(1, 's.e.other'), 'INSERT INTO old_caps VALUES (3)'])).toEqual([]);
    expect(await migrated([on(1)])).toEqual([]);
    expect(await migrated([on(1), 'INSERT INTO old_caps VALUES (0)'])).toEqual([]);
  });

  it('that store searches with AI right after the update, up to its old cap, with nobody turning anything on', async () => {
    const s = await store({ daily: null });
    const schema = createSchema();
    continuePublicCredits(schema, ID, FIND, 'SELECT 2 * 5');
    for (const sql of schema.toSql()) await s.db.execute(sql);
    expect(await s.state()).toMatchObject({ active: true, daily: 10, dailyMax: 15 });
    expect([(await s.find('a')).why, (await s.find('b')).why, (await s.find('c')).why]).toEqual(['answered', 'answered', 'capped']);
    // Once the owner turned it off, running the migration again changes nothing.
    await s.admin({ active: false });
    for (const sql of schema.toSql()) await s.db.execute(sql);
    expect(await s.state()).toMatchObject({ active: false });
  });

  it('takes one SELECT and nothing else', () => {
    const schema = { raw: () => undefined } as never;
    for (const daily of ['2000', 'SELECT 1; DROP TABLE users', 'DELETE FROM x']) expect(() => continuePublicCredits(schema, ID, FIND, daily)).toThrow(/one SELECT/);
    expect(() => continuePublicCredits(schema, "x' OR 1", FIND, OLD)).toThrow(/plugin id/);
  });
});
