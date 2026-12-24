/** P24-323: a plugin takes its own webhook out of the action lock, and nothing else. */
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, createRouter, respond, type Kernel, type Router } from '@solobrand/http';
import { assertStatus, createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { defineAppPlugin, definePlugins, type PluginSet } from './compose.js';
import { pluginExemptions, pluginExempts } from './exemptions.js';
import { parsePluginManifest } from './manifest.js';
import { pluginsProvider, pluginsToken, registerPluginRoutes } from './provider.js';
import { plugin } from './resolve.test.js';

const HOOK = 'POST /api/public/payments/webhook/:gateway';
const WHY = 'The gateway calls it, not a person: each one checks its signature.';
const manifest = (patch: Record<string, unknown> = {}): unknown => JSON.parse(JSON.stringify(plugin('s.commerce.payments', { framework: '^0.2.18', actions_exempt: { [HOOK]: WHY }, ...patch }))) as unknown;
const problems = (patch: Record<string, unknown>): string[] => {
  const r = parsePluginManifest(manifest(patch));
  return r.ok ? [] : [...new Set(r.issues.map((i) => i.key))];
};

const set = (routes: (r: Router) => void, patch: Record<string, unknown> = {}): PluginSet =>
  definePlugins({ context: { app: 'ecommerce', appVersion: '1.0.0', framework: '0.2.18' }, plugins: [{ manifest: manifest(patch), app: defineAppPlugin({ routes }) }] });
const webhook = (r: Router): void => r.group({ prefix: '/api/public/payments' }, (g) => void g.post('/webhook/:gateway', () => respond({ received: true })));

describe('plugin.json actions_exempt', () => {
  it('its own webhook, with a reason, is kept in the manifest', () => {
    const r = parsePluginManifest(manifest());
    expect(r.ok && r.manifest.actions_exempt).toEqual({ [HOOK]: WHY });
    expect(problems({ actions_exempt: { 'POST /api/public/payments/webhooks': WHY, 'POST /api/public/payments/webhook/stripe-v2/:id': WHY } })).toEqual([]);
    expect(problems({ actions_exempt: undefined, framework: '^0.1' })).toEqual([]);
  });

  it.each([
    ['another verb', 'PUT /api/public/payments/webhook/:gateway'],
    ['another plugin', 'POST /api/public/orders/webhook'],
    ['a module that only starts the same', 'POST /api/public/payments-x/webhook'],
    ['the app', 'POST /api/public/invitations/:token'],
    ['the panel', 'POST /api/payments/webhook'],
    ['a buyer', 'POST /api/buyer/payments/webhook'],
    ['a public route that is no webhook', 'POST /api/public/payments/pay'],
    ['a word that only starts the same', 'POST /api/public/payments/webhooked'],
    ['a path that climbs', 'POST /api/public/payments/webhook/../../orders'],
    ['a trailing slash', 'POST /api/public/payments/webhook/'],
    ['the site root', 'POST /webhook'],
  ])('refuses %s', (_name, route) => {
    expect(problems({ actions_exempt: { [route]: WHY } })).toEqual(['plugins.manifest.exempt_route']);
  });

  it('refuses no reason, one that hides in the terminal, and a framework that does not know the field', () => {
    for (const reason of ['', 'signed', `${WHY}\u001b[2K`, 'x'.repeat(301)]) expect(problems({ actions_exempt: { [HOOK]: reason } }), reason).toEqual(['plugins.manifest.invalid_field']);
    for (const framework of ['^0.2.1', '*', '>=0.2.0 <1.0.0', '0.2.17']) expect(problems({ framework }), framework).toEqual(['plugins.manifest.exempt_framework']);
  });

  it('exempts the route only behind the gate of the plugin that declares it, with nothing else on it', () => {
    const s = set(webhook);
    expect(pluginExemptions(s)).toEqual([{ plugin: 's.commerce.payments', route: HOOK, reason: WHY }]);
    const routesOf = (mount: (r: Router) => void) => {
      const router = createRouter();
      mount(router);
      return router.routes();
    };
    expect(routesOf((r) => registerPluginRoutes(s, r)).map((r) => pluginExempts(s, r))).toEqual([true]);
    // The same path registered by the app, or behind another plugin's gate: still locked.
    expect(routesOf(webhook).map((r) => pluginExempts(s, r))).toEqual([false]);
    expect(routesOf((r) => r.group({ middleware: ['plugin:s.commerce.other'] }, webhook)).map((r) => pluginExempts(s, r))).toEqual([false]);
    // Signed in: a person's change.
    const signed = set((r) => r.group({ middleware: ['auth'] }, webhook));
    expect(routesOf((r) => registerPluginRoutes(signed, r)).map((r) => pluginExempts(signed, r))).toEqual([false]);
    // Another route of the same plugin.
    const more = set((r) => void r.post('/api/public/payments/pay', () => respond({})));
    expect(routesOf((r) => registerPluginRoutes(more, r)).map((r) => pluginExempts(more, r))).toEqual([false]);
  });

  it('its own declared limit may be on it; any other middleware beside it takes the exemption away', () => {
    const limits = { hooks: [{ max: 60, perSeconds: 60 }] };
    const exempt = (...names: string[]) => {
      const s = set((r) => void r.post('/api/public/payments/webhook/:gateway', () => respond({})).middleware(...names), { limits });
      const router = createRouter();
      registerPluginRoutes(s, router);
      return router.routes().map((r) => pluginExempts(s, r));
    };
    expect(exempt('limit:hooks')).toEqual([true]);
    for (const names of [['limit:hooks', 'auth'], ['auth', 'limit:hooks'], ['limit:other'], ['limit:s.commerce.payments/hooks'], ['hooks'], ['scope:x'], ['plugin:s.commerce.payments'], ['buyer'], ['plugin-limit:s.commerce.other/hooks'], ['plugin-limit:s.commerce.paymentz/hooks']]) expect(exempt(...names), names.join()).toEqual([false]);
  });

  it('off, the exempt webhook is a 404; on, it answers without a session', async () => {
    const s = set(webhook);
    const database: ServiceProvider = { name: 'test.database', register: (app) => void app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database)) };
    let running: Application | null = null;
    const kernel = (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
      const app = createApplication({ env, providers: [database, pluginsProvider({ set: s })] });
      running = app;
      return { kernel: createKernel({ app, routes: () => {}, middleware: { auth: async () => new Response(null, { status: 401 }) } }), app };
    };
    const t = await createTestApp({ kernel, migrations: s.migrations, env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) } });
    const call = () => t.request('/api/public/payments/webhook/stripe', { method: 'POST', json: {} });
    assertStatus(await call(), 404);
    await (running as unknown as Application).make(pluginsToken).activate('s.commerce.payments');
    assertStatus(await call(), 200);
    await (running as unknown as Application).make(pluginsToken).deactivate('s.commerce.payments');
    assertStatus(await call(), 404);
  });
});
