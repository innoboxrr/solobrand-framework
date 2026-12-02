import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel } from '@solobrand/http';
import { createTestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { definePlugins, defineAppPlugin } from './compose.js';
import { contractsToken, createContractRegistry, defineContract, provide } from './contracts.js';
import { parsePluginManifest } from './manifest.js';
import { pluginsProvider, pluginsToken } from './provider.js';
import { resolvePlugins } from './resolve.js';
import { plugin } from './resolve.test.js';

interface Gateway {
  charge(minor: number): string;
}
const gateway = defineContract<Gateway>('payments.gateway', '1.0.0');
const ctx = { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.0' };
const base = (id: string) => ({
  $schema: 'https://solobrand.ai/schemas/plugin@1.json',
  id,
  version: '1.0.0',
  name: { es: id, en: id },
  description: { es: id, en: id },
  publisher: 'solobrand',
  targets: { ecommerce: '^1.0' },
  framework: '^0.1',
});

describe('contracts in plugin.json', () => {
  it('provides a version, consumes a range or { range, optional }; never its own', () => {
    const ok = parsePluginManifest({ ...base('solobrand.ecommerce.orders'), consumes: { 'payments.gateway': '^1', 'shipping.rates': { range: '^1', optional: true } } });
    expect(ok.ok && ok.manifest.consumes).toEqual({ 'payments.gateway': { range: '^1', optional: false }, 'shipping.rates': { range: '^1', optional: true } });
    expect(ok.ok && ok.manifest.provides).toEqual({});
    const own = parsePluginManifest({ ...base('solobrand.payments.stripe'), provides: { 'payments.gateway': '1.0.0' }, consumes: { 'payments.gateway': '^1' } });
    expect(own.ok ? [] : own.issues.map((i) => i.key)).toEqual(['plugins.manifest.consumes_own_contract']);
    for (const bad of [{ provides: { Payments: '1.0.0' } }, { provides: { 'payments.gateway': '^1' } }, { consumes: { 'payments.gateway': 'not a range' } }, { consumes: { single: '^1' } }]) {
      expect(parsePluginManifest({ ...base('solobrand.x.y'), ...bad }).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('resolving contracts', () => {
  const orders = plugin('solobrand.ecommerce.orders', { consumes: { 'payments.gateway': { range: '^1', optional: false } } });
  const stripe = plugin('solobrand.payments.stripe', { provides: { 'payments.gateway': '1.2.0' } });

  it('a required contract needs a provider in its range: a plugin or the app', () => {
    expect(resolvePlugins([orders, stripe], [], ctx).ok).toBe(true);
    expect(resolvePlugins([orders], [], ctx).issues.map((i) => [i.key, i.params?.['contract']])).toEqual([['plugins.resolve.no_provider', 'payments.gateway']]);
    expect(resolvePlugins([orders], [], { ...ctx, provides: { 'payments.gateway': '1.0.0' } }).ok).toBe(true);
    const old = plugin('solobrand.payments.old', { provides: { 'payments.gateway': '2.0.0' } });
    expect(resolvePlugins([orders, old], [], ctx).issues.map((i) => i.key)).toEqual(['plugins.resolve.contract_version']);
  });

  it('an optional contract may have no provider', () => {
    const lax = plugin('solobrand.ecommerce.orders', { consumes: { 'payments.gateway': { range: '^1', optional: true } } });
    expect(resolvePlugins([lax], [], ctx).ok).toBe(true);
  });
});

describe('provisions', () => {
  const manifest = (id: string, extra: Record<string, unknown>) => ({ ...base(id), targets: { ecommerce: '^1.0' }, ...extra });
  const input = (provides: Record<string, string>, given: ReturnType<typeof provide>[]) => ({
    context: ctx,
    plugins: [{ manifest: manifest('solobrand.payments.stripe', { provides }), app: defineAppPlugin({ provides: given }) }],
  });

  it('the code hands over exactly what plugin.json declares', () => {
    const impl: Gateway = { charge: () => 'ok' };
    expect(definePlugins(input({ 'payments.gateway': '1.0.0' }, [provide(gateway, impl)])).provisions.map((p) => [p.by, p.provision.contract])).toEqual([['solobrand.payments.stripe', 'payments.gateway']]);
    const issue = (fn: () => unknown): string => {
      try {
        fn();
        return 'none';
      } catch (e) {
        return String((e as { params?: { first?: string } }).params?.first ?? '');
      }
    };
    expect(issue(() => definePlugins(input({}, [provide(gateway, impl)])))).toContain('plugins.compose.undeclared_provision');
    expect(issue(() => definePlugins(input({ 'payments.gateway': '1.1.0' }, [provide(gateway, impl)])))).toContain('plugins.compose.provision_version');
    expect(issue(() => definePlugins(input({ 'payments.gateway': '1.0.0' }, [])))).toContain('plugins.compose.missing_provision');
  });

  it('the registry answers only active providers of the same major; the app’s own always', async () => {
    const active = new Set(['p.a.one']);
    const registry = createContractRegistry(
      [
        { by: 'app', provision: provide(gateway, { charge: () => 'app' }) },
        { by: 'p.a.one', provision: provide(gateway, { charge: () => 'one' }) },
        { by: 'p.a.two', provision: provide(gateway, { charge: () => 'two' }) },
        { by: 'p.a.three', provision: provide(defineContract<Gateway>('payments.gateway', '2.0.0'), { charge: () => 'three' }) },
      ],
      async (id) => active.has(id),
    );
    expect((await registry.implementations(gateway)).map((i) => i.impl.charge(1))).toEqual(['app', 'one']);
    active.add('p.a.two');
    expect((await registry.implementations(gateway)).map((i) => i.by)).toEqual(['app', 'p.a.one', 'p.a.two']);
    expect((await registry.implementation(gateway, 'p.a.two'))?.impl.charge(1)).toBe('two');
    expect(await registry.implementation(gateway, 'p.a.three')).toBeNull();
    expect(() => defineContract('Bad', '1.0.0')).toThrow();
    expect(contractsToken).toBeDefined();
    expect(typeof createApplication).toBe('function');
  });
});

describe('through pluginsProvider', () => {
  it('the app’s own provisions and every active plugin’s answer from contractsToken', async () => {
    const set = definePlugins({
      context: { ...ctx, provides: { 'payments.gateway': '1.0.0' } },
      plugins: [
        { manifest: { ...base('solobrand.ecommerce.orders'), consumes: { 'payments.gateway': '^1' } } },
        { manifest: { ...base('solobrand.payments.stripe'), provides: { 'payments.gateway': '1.0.0' } }, app: defineAppPlugin({ provides: [provide(gateway, { charge: (m) => `stripe ${m}` })] }) },
      ],
    });
    const db: ServiceProvider = { name: 'test.db', register: (app) => app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database)) };
    const t = await createTestApp({
      kernel: (env: Record<string, unknown>): { kernel: ReturnType<typeof createKernel>; app: Application } => {
        const app = createApplication({ env, providers: [db, pluginsProvider({ set, provides: [provide(gateway, { charge: (m) => `cash ${m}` })] })] });
        return { kernel: createKernel({ app, routes: () => {} }), app };
      },
      migrations: set.migrations,
      env: { APP_URL: 'https://app.test', APP_KEY: 'k'.repeat(48) },
    });
    const charge = async () => (await t.app.make(contractsToken).implementations(gateway)).map((i) => i.impl.charge(5));
    expect(await charge()).toEqual(['cash 5']);
    await t.app.make(pluginsToken).activate('solobrand.payments.stripe');
    expect(await charge()).toEqual(['cash 5', 'stripe 5']);
  });
});
