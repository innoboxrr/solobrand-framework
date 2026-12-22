/**
 * A plugin's actions (A4, M9), with the shape of the store's plugins: orders (a refund that moves
 * money), coupons (created by the team, checked by anyone) and a buyer's order tracking. Declared in
 * plugin.json, coded in the app entry, served by the action runner — on the screen through the
 * route the provider mounts, and on every other surface only while the plugin is on.
 */
import { ACTION_INVOCATIONS_TABLE, adaptedAction, createActionRunner, defineAction, requestRunnerOptions, setCreditCap, type ActionPrincipal, type ActionSpec, type ScreenRunnerOptions } from '@solobrand/actions';
import { AppError, createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, type HttpContext, type Kernel, type Middleware } from '@solobrand/http';
import { createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { pluginActionActive, pluginActionRoute } from './actions.js';
import { defineAppPlugin, definePlugins, pluginAction, type AppPluginEntry, type PluginSet } from './compose.js';
import { parsePluginManifest, type PluginManifest } from './manifest.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { plugin as basePlugin } from './resolve.test.js';

/** A plugin of these tests: they declare actions, which exist since 0.2 (plugin.json `framework`). */
const plugin: typeof basePlugin = (id, patch = {}) => basePlugin(id, { framework: '^0.2', ...patch });

const ORDERS = 'solobrand.ecommerce.orders';
const COUPONS = 'solobrand.ecommerce.coupons';

const refundOrder: ActionSpec = {
  label: { es: 'Reembolsar pedido', en: 'Refund order' },
  record: 'Order',
  input: { reason: 'string|max:200|nullable' },
  who: { permission: 'orders.refund' },
  risk: 'confirm',
  money: true,
  undone_by: 'irreversible',
  route: 'POST /api/orders/:id/refund',
  events: 'order.refunded',
};
const trackOrder: ActionSpec = {
  label: { es: 'Seguir mi pedido', en: 'Track my order' },
  kind: 'read',
  input: { code: 'string|max:20' },
  who: { buyer: true },
  risk: 'safe',
  undone_by: 'nothing',
  route: 'GET /api/buyer/orders/track',
};
const listOrders: ActionSpec = { label: { es: 'Listar pedidos', en: 'List orders' }, kind: 'read', who: { permission: 'orders.manage', scope: 'orders:read' }, risk: 'safe', undone_by: 'nothing' };

const createCoupon: ActionSpec = {
  label: { es: 'Crear cupón', en: 'Create coupon' },
  input: { code: 'string|max:20', percent: 'integer|min:1|max:90' },
  who: { permission: 'coupons.manage' },
  risk: 'safe',
  undone_by: 'coupons.archive_coupon',
  route: 'POST /api/coupons',
};
const archiveCoupon: ActionSpec = {
  label: { es: 'Archivar cupón', en: 'Archive coupon' },
  record: 'Coupon',
  who: { permission: 'coupons.manage' },
  risk: 'review',
  undone_by: 'coupons.create_coupon',
  route: 'DELETE /api/coupons/:id',
};
const checkCoupon: ActionSpec = {
  label: { es: 'Revisar cupón', en: 'Check coupon' },
  kind: 'read',
  input: { code: 'string|max:20' },
  who: { public: true },
  risk: 'safe',
  undone_by: 'nothing',
  route: 'GET /api/public/coupons/check',
};

function ordersManifest(patch: Partial<PluginManifest> = {}): PluginManifest {
  return plugin(ORDERS, {
    permissions: ['orders.refund', 'orders.manage'],
    events: { emits: ['order.refunded'], listens: [] },
    actions: { 'orders.refund_order': refundOrder, 'orders.track_order': trackOrder, 'orders.list_orders': listOrders },
    ...patch,
  });
}
const couponsManifest = (): PluginManifest =>
  plugin(COUPONS, { permissions: ['coupons.manage'], actions: { 'coupons.create_coupon': createCoupon, 'coupons.archive_coupon': archiveCoupon, 'coupons.check_coupon': checkCoupon } });

const AI_SEARCH = 'solobrand.ecommerce.ai-search';
const searchProducts: ActionSpec = {
  label: { es: 'Buscar productos', en: 'Search products' },
  kind: 'read',
  input: { q: 'string|max:80' },
  who: { buyer: true },
  risk: 'safe',
  undone_by: 'nothing',
  credits: 'metered',
  services: ['ai.search'],
  route: 'GET /api/buyer/search',
};
const aiSearchManifest = (): PluginManifest => plugin(AI_SEARCH, { services: ['ai.search'], actions: { 'ai_search.search_products': searchProducts } });
const aiSearchEntry = defineAppPlugin({ actions: { 'ai_search.search_products': pluginAction({ handle: (_call, input) => ({ q: input['q'], hits: [] }) }) } });

const json = (m: unknown): unknown => JSON.parse(JSON.stringify(m)) as unknown;

// ── The store's state (per test app) ──────────────────────────────────

interface Order {
  readonly id: number;
  readonly buyer: number;
  readonly user: number;
  refunded: boolean;
}

function storeEntries(): { orders: AppPluginEntry; coupons: AppPluginEntry; state: { orders: Order[]; coupons: Map<string, number>; handled: string[] } } {
  const state = { orders: [{ id: 1, buyer: 7, user: 1, refunded: false }, { id: 2, buyer: 8, user: 2, refunded: false }] as Order[], coupons: new Map<string, number>(), handled: [] as string[] };
  const orders = defineAppPlugin({
    actions: {
      'orders.refund_order': pluginAction<Order>({
        // Someone else's order is not found (the store's own rule: a team member refunds their sales).
        load: (call, id) => state.orders.find((o) => o.id === Number(id) && o.user === call.principal.id) ?? null,
        handle: (call, input, order) => {
          state.handled.push(call.surface);
          if (order === null) throw new AppError('not_found');
          order.refunded = true;
          return { id: order.id, refunded: true, reason: input['reason'] ?? null };
        },
      }),
      'orders.track_order': pluginAction({
        handle: (call, input) => ({ code: input['code'], buyer: call.principal.id, kind: call.principal.kind }),
      }),
      'orders.list_orders': pluginAction({ handle: () => state.orders.map((o) => ({ id: o.id })) }),
    },
  });
  const coupons = defineAppPlugin({
    actions: {
      'coupons.create_coupon': pluginAction({
        handle: (_call, input) => {
          state.coupons.set(String(input['code']), Number(input['percent']));
          return { code: input['code'], percent: input['percent'] };
        },
      }),
      'coupons.archive_coupon': pluginAction<{ code: string }>({
        load: (_call, id) => ([...state.coupons.keys()][Number(id) - 1] !== undefined ? { code: [...state.coupons.keys()][Number(id) - 1] ?? '' } : null),
        handle: (_call, _input, c) => (c !== null && state.coupons.delete(c.code) ? { archived: c.code } : null),
      }),
      'coupons.check_coupon': pluginAction({ handle: (_call, input) => ({ code: input['code'], valid: state.coupons.has(String(input['code'])) }) }),
    },
  });
  return { orders, coupons, state };
}

const context = { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.1' };

// ── plugin.json → actions ─────────────────────────────────────────────

describe('plugin.json → actions (A4)', () => {
  const issuesOf = (m: unknown): string[] => {
    const r = parsePluginManifest(json(m));
    return r.ok ? [] : r.issues.map((i) => `${i.key} ${i.path}`);
  };

  it('a store plugin declares its actions; without actions the manifest is what it always was', () => {
    const r = parsePluginManifest(json(ordersManifest()));
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.manifest.actions ?? {})).toEqual(['orders.refund_order', 'orders.track_order', 'orders.list_orders']);
    const plain = parsePluginManifest(json(plugin('s.e.catalogo')));
    expect(plain.ok && 'actions' in plain.manifest).toBe(false);
  });

  it('every declaration is checked by @solobrand/actions, at its path', () => {
    const money = { ...refundOrder, risk: 'review' };
    expect(issuesOf(ordersManifest({ actions: { 'orders.refund_order': money as ActionSpec } }))).toEqual([
      'actions.spec.irreversible_confirm actions.orders.refund_order.risk',
      'actions.spec.money_confirm actions.orders.refund_order.risk',
    ]);
    expect(issuesOf(ordersManifest({ actions: { Refund: createCoupon } }))).toContain('actions.spec.id actions.Refund');
    expect(issuesOf(ordersManifest({ actions: { 'orders.list_orders': { ...listOrders, who: {} } } }))).toEqual(['actions.spec.who actions.orders.list_orders.who']);
  });

  it('the id is under the plugin’s module; permission, services and event are the plugin’s own; the undo is one of its actions', () => {
    expect(issuesOf(ordersManifest({ actions: { 'coupons.create_coupon': { ...createCoupon, who: { permission: 'orders.manage' }, undone_by: 'orders.list_orders' } } }))).toEqual([
      'plugins.manifest.action_module actions.coupons.create_coupon',
      'plugins.manifest.action_undone actions.coupons.create_coupon.undone_by',
    ]);
    expect(issuesOf(ordersManifest({ permissions: ['orders.manage'], events: { emits: [], listens: [] } }))).toEqual([
      'plugins.manifest.action_permission actions.orders.refund_order.who.permission',
      'plugins.manifest.action_event actions.orders.refund_order.events',
    ]);
    const search: ActionSpec = { label: { es: 'Buscar', en: 'Search' }, kind: 'read', input: { q: 'string|max:80' }, who: { public: true }, risk: 'safe', undone_by: 'nothing', credits: 'metered', services: ['ai.search'] };
    expect(issuesOf(plugin('solobrand.ecommerce.ai-search', { actions: { 'ai_search.search_products': search } }))).toEqual([
      'plugins.manifest.action_service actions.ai_search.search_products.services',
      'plugins.manifest.action_public_credits actions.ai_search.search_products.credits',
    ]);
    // A module with `-`: its id uses `_`, its permission keeps the module as plugin.json writes it.
    expect(issuesOf(plugin('solobrand.ecommerce.ai-search', { services: ['ai.search'], permissions: ['ai-search.manage'], actions: { 'ai_search.search_products': { ...search, who: { permission: 'ai-search.manage' } } } }))).toEqual([]);
    // For buyers (with their daily cap) it is fine.
    expect(issuesOf(plugin('solobrand.ecommerce.ai-search', { services: ['ai.search'], actions: { 'ai_search.search_products': { ...search, who: { buyer: true } } } }))).toEqual([]);
  });

  it('a route is the screen’s: under /api, never a GET that writes, and where its `who` can reach it', () => {
    const at = (route: string, patch: Partial<ActionSpec> = {}): string[] => issuesOf(plugin(COUPONS, { permissions: ['coupons.manage'], actions: { 'coupons.create_coupon': { ...createCoupon, undone_by: 'irreversible', risk: 'confirm', route, ...patch } } }));
    expect(at('POST /api/coupons')).toEqual([]);
    expect(at('POST /coupons')).toEqual(['plugins.manifest.action_route_api actions.coupons.create_coupon.route']);
    expect(at('GET /api/coupons/new')).toEqual([]); // a GET route without `kind` is a read
    expect(at('GET /api/coupons/new', { kind: 'change' })).toEqual(['plugins.manifest.action_route_get actions.coupons.create_coupon.route']);
    // A team action under an open path would never see the session; a public one off it never sees a guest.
    expect(at('POST /api/public/coupons')).toEqual(['plugins.manifest.action_route_public actions.coupons.create_coupon.route']);
    expect(at('POST /api/coupons', { who: { public: true } })).toEqual(['plugins.manifest.action_route_public actions.coupons.create_coupon.route']);
    expect(at('POST /api/buyer/coupons')).toEqual(['plugins.manifest.action_route_buyer actions.coupons.create_coupon.route']);
    expect(at('POST /api/coupons', { who: { buyer: true } })).toEqual(['plugins.manifest.action_route_buyer actions.coupons.create_coupon.route']);
    expect(at('POST /api/buyer/coupons', { who: { buyer: true } })).toEqual([]);
    // Besides the record's :id, a path param is an input field the action declares (`code` is): undeclared or odd names are refused.
    expect(at('POST /api/coupons/:code/redeem')).toEqual([]);
    expect(at('POST /api/coupons/:coupon/redeem')).toEqual(['plugins.manifest.action_route_params actions.coupons.create_coupon.route']);
    expect(at('POST /api/coupons/:Code/redeem', { input: { Code: 'string' } })).toEqual(['actions.spec.field_name actions.coupons.create_coupon.input.Code']);
    // Actions exist since 0.2: a plugin that declares them cannot admit 0.1.
    expect(issuesOf(basePlugin(COUPONS, { framework: '^0.1', permissions: ['coupons.manage'], actions: { 'coupons.create_coupon': createCoupon, 'coupons.archive_coupon': archiveCoupon } }))).toEqual(['plugins.manifest.actions_framework framework']);
    expect(issuesOf(basePlugin(COUPONS, { framework: '>=0.1.13 <1', permissions: ['coupons.manage'], actions: { 'coupons.create_coupon': createCoupon, 'coupons.archive_coupon': archiveCoupon } }))).toEqual(['plugins.manifest.actions_framework framework']);
    expect(at('POST /api/coupons/archive', { record: 'Coupon' })).toEqual(['plugins.manifest.action_route_record actions.coupons.create_coupon.route']);
    const twice = plugin(COUPONS, { permissions: ['coupons.manage'], actions: { 'coupons.create_coupon': createCoupon, 'coupons.archive_coupon': { ...archiveCoupon, route: 'POST /api/coupons' } } });
    expect(issuesOf(twice)).toEqual(['plugins.manifest.action_route_record actions.coupons.archive_coupon.route', 'plugins.manifest.action_route_duplicate actions.coupons.archive_coupon.route']);
  });
});

// ── The composition ───────────────────────────────────────────────────

describe('definePlugins: declaration from plugin.json, code from the app entry', () => {
  it('joins them, each action with its plugin; the declaration is the manifest’s', () => {
    const { orders, coupons } = storeEntries();
    const set = definePlugins({ context, plugins: [{ manifest: json(ordersManifest()), app: orders }, { manifest: json(couponsManifest()), app: coupons }] });
    // In plugin order (the resolution's), each with the plugin that declares it.
    expect(set.actions.map((a) => [a.declaration.id, a.declaration.plugin])).toEqual([
      ['coupons.create_coupon', COUPONS],
      ['coupons.archive_coupon', COUPONS],
      ['coupons.check_coupon', COUPONS],
      ['orders.refund_order', ORDERS],
      ['orders.track_order', ORDERS],
      ['orders.list_orders', ORDERS],
    ]);
    const refund = set.actions.find((a) => a.declaration.id === 'orders.refund_order')?.declaration;
    expect(refund).toMatchObject({ risk: 'confirm', money: true, undone_by: 'irreversible', autonomy: 'manual', route: 'POST /api/orders/:id/refund' });
    expect(definePlugins({ context, plugins: [{ manifest: json(plugin('s.e.catalogo')) }] }).actions).toEqual([]);
  });

  const composing = (plugins: Parameters<typeof definePlugins>[0]['plugins']): string => {
    try {
      definePlugins({ context, plugins });
      return 'ok';
    } catch (error) {
      return String((error as AppError).params?.['first'] ?? error);
    }
  };

  it('no action without its code, no code without its declaration', () => {
    const { orders } = storeEntries();
    expect(composing([{ manifest: json(ordersManifest()) }])).toContain('plugins.compose.missing_action');
    const extra = defineAppPlugin({ actions: { ...orders.actions, 'orders.cancel_order': pluginAction({ handle: () => null }) } });
    expect(composing([{ manifest: json(ordersManifest()), app: extra }])).toContain('plugins.compose.undeclared_action');
  });

  it('a record action’s code loads its row; two plugins cannot declare one id', () => {
    const { orders } = storeEntries();
    const noLoad = defineAppPlugin({ actions: { ...orders.actions, 'orders.refund_order': pluginAction({ handle: () => null }) } });
    expect(composing([{ manifest: json(ordersManifest()), app: noLoad }])).toContain('plugins.compose.action_load');
    const twin = plugin('acme.shop.orders', { permissions: ['orders.manage'], actions: { 'orders.list_orders': listOrders } });
    expect(composing([{ manifest: json(ordersManifest()), app: orders }, { manifest: json(twin), app: defineAppPlugin({ actions: { 'orders.list_orders': pluginAction({ handle: () => [] }) } }) }])).toContain(
      'plugins.compose.action_duplicate',
    );
  });
});

// ── At runtime ────────────────────────────────────────────────────────

const databaseProvider: ServiceProvider = {
  name: 'test.database',
  register(app) {
    app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database));
  },
};

/** The team's permissions, by user (a stand-in for the app's gate). */
const TEAM: Readonly<Record<number, readonly string[]>> = { 1: ['orders.refund', 'coupons.manage'], 2: ['orders.refund'], 3: [] };

async function boot(options: { buyer?: boolean } = {}) {
  const entries = storeEntries();
  const set: PluginSet = definePlugins({
    context,
    plugins: [
      { manifest: json(ordersManifest()), app: entries.orders },
      { manifest: json(couponsManifest()), app: entries.coupons },
      { manifest: json(aiSearchManifest()), app: aiSearchEntry },
    ],
  });
  const runner = (ctx: HttpContext): ScreenRunnerOptions => ({ ...requestRunnerOptions(ctx),  can: (p: ActionPrincipal, permission: string) => p.id !== null && (TEAM[p.id] ?? []).includes(permission), emit: async () => {} });
  const kernel = (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
    const app = createApplication({
      env,
      providers: [
        databaseProvider,
        pluginsProvider({
          set,
          actions: { runner, ...(options.buyer === true ? { buyer: async (ctx: HttpContext) => (ctx.request.headers.get('x-buyer') !== null ? { id: Number(ctx.request.headers.get('x-buyer')) } : null) } : {}) },
        }),
      ],
    });
    // A stand-in for @solobrand/auth's `auth`: `x-user` is a session, `x-token` a key with no scopes.
    const auth: Middleware = async (ctx, next) => {
      const session = ctx.request.headers.get('x-user');
      const key = ctx.request.headers.get('x-token');
      if (session === null && key === null) return Response.json({ code: 'unauthenticated' }, { status: 401 });
      ctx.user = { id: Number(session ?? key), email: 'u@example.test', emailVerifiedAt: null, via: session !== null ? 'session' : 'token', scopes: session !== null ? '*' : [] };
      return next();
    };
    return { kernel: createKernel({ app, routes: () => {}, middleware: { auth } }), app };
  };
  const t = await createTestApp({ kernel, migrations: set.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
  return { t, set, state: entries.state };
}

const as = (user: number, body?: unknown, extra: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'x-user': String(user), 'Content-Type': 'application/json', 'Accept-Language': 'en', ...extra },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

describe('the routes of a plugin’s actions go through the runner', () => {
  it('off, the plugin’s action routes are a 404, like the rest of its routes', async () => {
    const { t } = await boot();
    expect((await t.request('/api/coupons', as(1, { code: 'NAVIDAD', percent: 20 }))).status).toBe(404);
    expect((await t.request('/api/public/coupons/check?code=NAVIDAD')).status).toBe(404);
  });

  it('on, the team member with the permission creates a coupon — and it leaves its audit row', async () => {
    const { t, state } = await boot();
    await t.app.make(pluginsToken).activate(COUPONS);
    const res = await t.request('/api/coupons', as(1, { code: 'NAVIDAD', percent: 20, extra: 'dropped' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { code: 'NAVIDAD', percent: 20 } });
    expect(state.coupons.get('NAVIDAD')).toBe(20);
    const db = t.app.make(dbTokens.database);
    const rows = await db.select<{ action: string; surface: string; code: string }>(`SELECT action, surface, code FROM ${ACTION_INVOCATIONS_TABLE}`);
    expect(rows).toEqual([{ action: 'coupons.create_coupon', surface: 'ui', code: 'ok' }]);
  });

  it('closed by default: no session is a 401, no permission a 403, bad input a 422, a key on the screen is refused', async () => {
    const { t, state } = await boot();
    await t.app.make(pluginsToken).activate(COUPONS);
    expect((await t.request('/api/coupons', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } })).status).toBe(401);
    const forbidden = await t.request('/api/coupons', as(3, { code: 'X', percent: 10 }));
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ code: 'forbidden' });
    const invalid = await t.request('/api/coupons', as(1, { code: 'X', percent: 95 }));
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ code: 'invalid_input', errors: { percent: [expect.any(String)] } });
    const key = await t.request('/api/coupons', { method: 'POST', body: JSON.stringify({ code: 'K', percent: 10 }), headers: { 'x-token': '1', 'Content-Type': 'application/json' } });
    expect(key.status).toBe(403);
    expect(await key.json()).toMatchObject({ code: 'surface_off' });
    expect([...state.coupons.keys()]).toEqual([]);
  });

  it('the record is the route’s :id, filtered by its owner: someone else’s order is a 404; the click is the yes of a confirm', async () => {
    const { t, state } = await boot();
    await t.app.make(pluginsToken).activate(ORDERS);
    const mine = await t.request('/api/orders/1/refund', as(1, { reason: 'damaged', id: 2 }));
    expect(mine.status).toBe(200);
    expect(await mine.json()).toEqual({ data: { id: 1, refunded: true, reason: 'damaged' } });
    // An `id` in the body never picks the row; user 1 cannot see order 2 at all.
    expect(state.orders[1]?.refunded).toBe(false);
    const other = await t.request('/api/orders/2/refund', as(1, {}));
    expect(other.status).toBe(404);
    expect(state.handled).toEqual(['ui']);
  });

  it('a public action answers a guest, its query as the input', async () => {
    const { t } = await boot();
    await t.app.make(pluginsToken).activate(COUPONS);
    await t.request('/api/coupons', as(1, { code: 'NAVIDAD', percent: 20 }));
    const res = await t.request('/api/public/coupons/check?code=NAVIDAD');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { code: 'NAVIDAD', valid: true } });
  });

  it('a buyer action answers the app’s buyer; with no buyer (or no way to know one) it is a 401', async () => {
    const withBuyers = await boot({ buyer: true });
    await withBuyers.t.app.make(pluginsToken).activate(ORDERS);
    const res = await withBuyers.t.request('/api/buyer/orders/track?code=AB12', { headers: { 'x-buyer': '7' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { code: 'AB12', buyer: 7, kind: 'buyer' } });
    expect((await withBuyers.t.request('/api/buyer/orders/track?code=AB12')).status).toBe(401);
    // A team session open in the same browser (the owner buying in her own store): the buyer still calls (0.2.3).
    const both = await withBuyers.t.request('/api/buyer/orders/track?code=AB12', { headers: { 'x-buyer': '7', 'x-user': '1' } });
    expect(both.status).toBe(200);
    expect(await both.json()).toEqual({ data: { code: 'AB12', buyer: 7, kind: 'buyer' } });
    const without = await boot();
    await without.t.app.make(pluginsToken).activate(ORDERS);
    expect((await without.t.request('/api/buyer/orders/track?code=AB12', { headers: { 'x-buyer': '7' } })).status).toBe(401);
  });

  it('a buyer spends the owner’s credits only under a daily cap: none set, the screen route refuses (SB·6)', async () => {
    const { t } = await boot({ buyer: true });
    await t.app.make(pluginsToken).activate(AI_SEARCH);
    const asBuyer = { headers: { 'x-buyer': '7', 'Accept-Language': 'en' } };
    const missing = await t.request('/api/buyer/search?q=zapatos', asBuyer);
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ code: 'credit_cap_missing' });
    const db = t.app.make(dbTokens.database);
    await setCreditCap(db, 'ai_search.search_products', { daily: 2, perCall: 1 });
    expect((await t.request('/api/buyer/search?q=zapatos', asBuyer)).status).toBe(200);
    expect((await t.request('/api/buyer/search?q=botas', asBuyer)).status).toBe(200);
    const reached = await t.request('/api/buyer/search?q=tenis', asBuyer);
    expect(reached.status).toBe(429);
    expect(await reached.json()).toMatchObject({ code: 'credit_cap_reached' });
    // Another buyer has a cap of their own.
    expect((await t.request('/api/buyer/search?q=tenis', { headers: { 'x-buyer': '8' } })).status).toBe(200);
  });

  it('a guest never spends: a public metered action (refused in plugin.json too) is forbidden on its screen route', async () => {
    const { t } = await boot();
    const held: string[] = [];
    const credits = { configured: async () => true, hold: async () => (held.push('hold'), { ok: true as const, held: { amount: 1, day: '2026-12-21' } }), release: async () => {} };
    const handled: string[] = [];
    const open = defineAction<HttpContext>('ai_search.search_products', { ...searchProducts, who: { public: true }, route: 'GET /api/public/search' }, { handle: () => void handled.push('ran') }, { plugin: AI_SEARCH });
    await t.app.make(pluginsToken).activate(AI_SEARCH);
    const route = pluginActionRoute(open, { runner: () => ({ credits }) });
    const url = new URL('https://app.test/api/public/search?q=zapatos');
    const ctx = { request: new Request(url, { headers: { 'Accept-Language': 'en' } }), url, method: 'GET', params: {}, query: url.searchParams, app: t.app, container: t.app, user: null, locals: new Map(), body: async () => ({}), ip: null } as unknown as HttpContext;
    const res = await route(ctx);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'forbidden' });
    expect(held).toEqual([]);
    expect(handled).toEqual([]);
  });

  it('the route is the action’s screenAction: M7’s runtime lock recognizes it by identity (adaptedAction)', () => {
    const { orders } = storeEntries();
    const set = definePlugins({ context, plugins: [{ manifest: json(ordersManifest()), app: orders }] });
    const refund = set.actions.find((a) => a.declaration.id === 'orders.refund_order');
    expect(refund).toBeDefined();
    if (refund === undefined) return;
    const route = pluginActionRoute(refund);
    expect(route.action).toBe('orders.refund_order');
    expect(adaptedAction(route, set.actions)).toBe('orders.refund_order');
    // A handler merely named after it is not it.
    const impostor = Object.assign(async () => new Response(), { action: 'orders.refund_order' });
    expect(adaptedAction(impostor, set.actions)).toBeNull();
  });
});

describe('pluginActionActive: off, a plugin’s actions do not exist on any surface', () => {
  it('the app’s runner (MCP, SoloBrand) sees them only while the plugin is on', async () => {
    const { t, set } = await boot();
    // The app's MCP passes its request; the gate only reads its container.
    const ctx = { container: t.app } as unknown as HttpContext;
    const runner = createActionRunner<HttpContext>({ actions: set.actions, active: pluginActionActive, can: (p, permission) => p.id !== null && permission === 'orders.manage' });
    const key: ActionPrincipal = { kind: 'user', id: 1, scopes: ['orders:read'], via: { kind: 'app' } };
    const off = await runner.run('orders.list_orders', {}, { principal: key, surface: 'mcp', context: ctx, locale: 'en' });
    expect(off).toMatchObject({ ok: false, status: 404, error: { code: 'unknown_action' } });
    expect((await runner.available({ principal: key, surface: 'mcp', context: ctx })).map((d) => d.id)).toEqual([]);
    await t.app.make(pluginsToken).activate(ORDERS);
    expect(await runner.run('orders.list_orders', {}, { principal: key, surface: 'mcp', context: ctx })).toEqual({ ok: true, status: 200, data: [{ id: 1 }, { id: 2 }] });
    expect((await runner.available({ principal: key, surface: 'mcp', context: ctx })).map((d) => d.id)).toEqual(['orders.list_orders']);
    await t.app.make(pluginsToken).deactivate(ORDERS);
    expect(await runner.run('orders.list_orders', {}, { principal: key, surface: 'mcp', context: ctx })).toMatchObject({ error: { code: 'unknown_action' } });
  });

  it('the app’s own actions are always there; without the plugins provider, a plugin’s are not', async () => {
    const { set } = await boot();
    const decl = set.actions[0]?.declaration;
    expect(decl).toBeDefined();
    if (decl === undefined) return;
    const bare = createApplication({ env: {} });
    expect(await pluginActionActive({ ...decl, plugin: null }, { container: bare })).toBe(true);
    expect(await pluginActionActive(decl, { container: bare })).toBe(false);
  });
});

// ── The lock at run time over plugins (SB·6b, M12·plugins-en-candado) ─────

describe('registerPluginRoutes: the contract test sees exactly what pluginsProvider mounts', () => {
  it("a plugin's hand route that writes is not an action; its action routes are, by identity", async () => {
    const { createRouter } = await import('@solobrand/http');
    const { registerPluginRoutes } = await import('./provider.js');
    const { orders, coupons } = storeEntries();
    const loose = defineAppPlugin({ ...coupons, routes: (r) => void r.post('/api/coupons/import', async () => new Response(null, { status: 204 })) });
    const set = definePlugins({ context, plugins: [{ manifest: json(ordersManifest()), app: orders }, { manifest: json(couponsManifest()), app: loose }] });
    const router = createRouter();
    registerPluginRoutes(set, router);
    const writes = router.routes().filter((r) => r.method !== 'GET');
    const unadapted = writes.filter((r) => adaptedAction(r.handler, set.actions) === null).map((r) => `${r.method} ${r.path}`);
    expect(unadapted).toEqual(['POST /api/coupons/import']);
    expect(writes.filter((r) => adaptedAction(r.handler, set.actions) !== null).map((r) => r.action).sort()).toEqual(['coupons.archive_coupon', 'coupons.create_coupon', 'orders.refund_order']);
    // Every one sits behind its plugin's gate.
    for (const r of writes) expect(r.middleware.some((m) => m.startsWith('plugin:'))).toBe(true);
  });

  it('an action route also runs the middleware its declaration names (a limit per IP), after its plugin gate (0.2.3)', async () => {
    const { createRouter } = await import('@solobrand/http');
    const { registerPluginRoutes } = await import('./provider.js');
    const { orders } = storeEntries();
    const limited = ordersManifest({ actions: { ...ordersManifest().actions, 'orders.refund_order': { ...(ordersManifest().actions?.['orders.refund_order'] as ActionSpec), middleware: ['public-form'] } } });
    const set = definePlugins({ context, plugins: [{ manifest: json(limited), app: orders }] });
    const router = createRouter();
    registerPluginRoutes(set, router);
    const refund = router.routes().find((r) => r.action === 'orders.refund_order');
    expect(refund?.middleware).toContain('public-form');
    expect(refund?.middleware.findIndex((m) => m.startsWith('plugin:'))).toBeLessThan(refund?.middleware.indexOf('public-form') ?? -1);
    expect(router.routes().find((r) => r.action === 'orders.track_order')?.middleware).not.toContain('public-form');
    // body_limit (0.2.5): its route's own cap.
    const big = ordersManifest({ actions: { ...ordersManifest().actions, 'orders.refund_order': { ...(ordersManifest().actions?.['orders.refund_order'] as ActionSpec), body_limit: 2048 } } });
    const r2 = createRouter();
    registerPluginRoutes(definePlugins({ context, plugins: [{ manifest: json(big), app: orders }] }), r2);
    const bigRefund = r2.routes().find((r) => r.action === 'orders.refund_order');
    const found = r2.match(bigRefund?.method ?? 'POST', (bigRefund?.path ?? '').replace(':id', '1'));
    expect(found.kind === 'found' ? found.route.maxBody : null).toBe(2048);
  });
});
