/** P24-141.1 at runtime: turning plugins on and off respects contracts; errors name plugins (anexo C H-02). */
import { fakeClock } from '@solobrand/core';
import { createDatabase, createMigrator } from '@solobrand/db';
import { createSqliteD1 } from '../../testing/src/sqlite-d1.js';
import { createValidator } from '@solobrand/validation';
import { describe, expect, it } from 'vitest';
import { pluginsMessages } from './messages.js';
import { createPluginRegistry, createPluginStatesTable } from './registry.js';
import { plugin } from './resolve.test.js';
import { createSecretBox } from './secrets.js';

const nm = (es: string, en: string) => ({ name: { es, en } });

async function setup(appProvides?: Record<string, string>) {
  const db = createDatabase(createSqliteD1());
  await createMigrator(db, [createPluginStatesTable]).migrate();
  const order = [
    plugin('s.e.catalog', nm('Catálogo', 'Catalog')),
    plugin('s.p.stripe', { ...nm('Stripe', 'Stripe'), provides: { 'payments.gateway': '1.2.0' } }),
    plugin('s.p.manual', { ...nm('Pago manual', 'Manual payment'), provides: { 'payments.gateway': '1.0.0' } }),
    plugin('s.p.legacy', { ...nm('Pasarela vieja', 'Old gateway'), provides: { 'payments.gateway': '2.0.0' } }),
    plugin('s.e.orders', { ...nm('Pedidos', 'Orders'), requires: { 's.e.catalog': '^1' }, consumes: { 'payments.gateway': { range: '^1', optional: false }, 'shipping.rates': { range: '^1', optional: true } } }),
  ];
  const registry = createPluginRegistry(order, {
    db,
    validator: createValidator(),
    clock: fakeClock(new Date('2026-12-09T10:00:00Z')),
    secrets: () => createSecretBox('k'.repeat(48)),
    ...(appProvides !== undefined ? { appProvides } : {}),
  });
  return registry;
}

describe('contracts when turning plugins on and off', () => {
  it('a consumer needs an ACTIVE provider in range; an optional contract never blocks', async () => {
    const r = await setup();
    await r.activate('s.e.catalog');
    await expect(r.activate('s.e.orders')).rejects.toMatchObject({
      code: 'invalid_state',
      messageKey: 'plugins.errors.contract_inactive',
      params: { id: 's.e.orders', contract: 'payments.gateway', providers: 's.p.stripe, s.p.manual', name_es: 'Pedidos', providers_es: 'Stripe, Pago manual', providers_en: 'Stripe, Manual payment' },
    });
    // A provider of another major does not count.
    await r.activate('s.p.legacy');
    await expect(r.activate('s.e.orders')).rejects.toMatchObject({ messageKey: 'plugins.errors.contract_inactive' });
    await r.activate('s.p.manual');
    await r.activate('s.e.orders');
    expect(await r.active()).toEqual(['s.e.catalog', 's.p.manual', 's.p.legacy', 's.e.orders']);
  });

  it('the last active provider an active consumer needs stays on; with another one it can go', async () => {
    const r = await setup();
    for (const id of ['s.e.catalog', 's.p.manual', 's.e.orders']) await r.activate(id);
    await expect(r.deactivate('s.p.manual')).rejects.toMatchObject({
      messageKey: 'plugins.errors.provides_required',
      params: { id: 's.p.manual', contract: 'payments.gateway', dependents: 's.e.orders', name_es: 'Pago manual', dependents_es: 'Pedidos', dependents_en: 'Orders' },
    });
    await r.activate('s.p.stripe');
    await r.deactivate('s.p.manual');
    await expect(r.deactivate('s.p.stripe')).rejects.toMatchObject({ messageKey: 'plugins.errors.provides_required' });
    await r.deactivate('s.e.orders');
    await r.deactivate('s.p.stripe');
    expect(await r.active()).toEqual(['s.e.catalog']);
  });

  it('a contract the app provides satisfies the consumer and never pins a plugin', async () => {
    const r = await setup({ 'payments.gateway': '1.0.0' });
    await r.activate('s.e.catalog');
    await r.activate('s.e.orders');
    await r.activate('s.p.manual');
    await r.deactivate('s.p.manual');
    expect(await r.isActive('s.e.orders')).toBe(true);
  });

  it('requires errors name the plugins too; states expose consumes and provides', async () => {
    const r = await setup();
    await expect(r.activate('s.e.orders')).rejects.toMatchObject({ messageKey: 'plugins.errors.requires_inactive', params: { missing: 's.e.catalog', name_es: 'Pedidos', missing_es: 'Catálogo', missing_en: 'Catalog' } });
    for (const id of ['s.e.catalog', 's.p.manual', 's.e.orders']) await r.activate(id);
    await expect(r.deactivate('s.e.catalog')).rejects.toMatchObject({ messageKey: 'plugins.errors.required_by', params: { dependents: 's.e.orders', name_es: 'Catálogo', dependents_es: 'Pedidos' } });
    const orders = (await r.states()).find((s) => s.id === 's.e.orders');
    expect(orders?.consumes['payments.gateway']).toEqual({ range: '^1', optional: false });
    expect((await r.states()).find((s) => s.id === 's.p.stripe')?.provides).toEqual({ 'payments.gateway': '1.2.0' });
  });

  it('the texts render in both languages with the names', () => {
    for (const l of ['es', 'en'] as const) {
      for (const key of ['plugins.errors.requires_inactive', 'plugins.errors.required_by', 'plugins.errors.contract_inactive', 'plugins.errors.provides_required'] as const) {
        expect(pluginsMessages[l][key]).toContain(`{name_${l}}`);
      }
    }
  });
});
