import { fakeClock } from '@solobrand/core';
import { createDatabase, createMigrator } from '@solobrand/db';
// Not exported from @solobrand/testing's index (createTestApp uses it inside): the same in-memory D1.
import { createSqliteD1 } from '../../testing/src/sqlite-d1.js';
import { createValidator } from '@solobrand/validation';
import { describe, expect, it } from 'vitest';
import { createPluginRegistry, createPluginStatesTable, STATES_TABLE } from './registry.js';
import { plugin } from './resolve.test.js';
import { createSecretBox } from './secrets.js';

const KEY = 'k'.repeat(48);

async function setup() {
  const db = createDatabase(createSqliteD1());
  await createMigrator(db, [createPluginStatesTable]).migrate();
  const order = [
    plugin('s.e.catalogo'),
    plugin('s.e.pedidos', { requires: { 's.e.catalogo': '^1' } }),
    plugin('s.e.cupones', { requires: { 's.e.pedidos': '^1' }, settings: { max: 'integer|min:1|max:10', api_key: 'secret|required|string|max:200', nota: 'string|nullable' } }),
    plugin('s.e.viejo', { requires: { 's.e.catalogo': '^2' } }),
  ];
  let boxes = 0;
  const registry = createPluginRegistry(order, {
    db,
    validator: createValidator(),
    clock: fakeClock(new Date('2026-12-01T10:00:00Z')),
    secrets: () => {
      boxes++;
      return createSecretBox(KEY);
    },
  });
  return { db, registry, boxes: () => boxes };
}

describe('the registry', () => {
  it('nothing is active until someone activates it', async () => {
    const { registry } = await setup();
    expect(await registry.isActive('s.e.catalogo')).toBe(false);
    expect(await registry.isActive('s.e.no-instalado')).toBe(false);
    expect(await registry.active()).toEqual([]);
    expect(registry.manifest('s.e.catalogo')?.id).toBe('s.e.catalogo');
    expect(registry.manifest('nope')).toBeNull();
    expect(registry.manifests()).toHaveLength(4);
  });

  it('activates in dependency order and refuses what lacks a dependency', async () => {
    const { registry } = await setup();
    await expect(registry.activate('s.e.pedidos')).rejects.toMatchObject({ code: 'invalid_state', messageKey: 'plugins.errors.requires_inactive', params: { missing: 's.e.catalogo' } });
    await registry.activate('s.e.catalogo');
    await registry.activate('s.e.pedidos');
    await registry.activate('s.e.pedidos'); // idempotent
    expect(await registry.active()).toEqual(['s.e.catalogo', 's.e.pedidos']);
    // installed but its requirement's version does not fit
    await expect(registry.activate('s.e.viejo')).rejects.toMatchObject({ params: { missing: 's.e.catalogo' } });
    await expect(registry.activate('s.e.fantasma')).rejects.toMatchObject({ code: 'not_found', messageKey: 'plugins.errors.unknown' });
  });

  it('refuses to deactivate what an active plugin needs', async () => {
    const { registry } = await setup();
    await registry.activate('s.e.catalogo');
    await registry.activate('s.e.pedidos');
    await expect(registry.deactivate('s.e.catalogo')).rejects.toMatchObject({ code: 'invalid_state', params: { dependents: 's.e.pedidos' } });
    await registry.deactivate('s.e.pedidos');
    await registry.deactivate('s.e.pedidos'); // already off: nothing to do
    await registry.deactivate('s.e.cupones'); // never had a row
    await registry.deactivate('s.e.catalogo');
    expect(await registry.active()).toEqual([]);
  });

  it('states include rows of plugins that were removed, never active', async () => {
    const { db, registry } = await setup();
    await registry.activate('s.e.catalogo');
    await db.execute(`INSERT INTO ${STATES_TABLE} (plugin_id, version, active, settings, created_at, updated_at) VALUES ('s.e.quitado', '0.9.0', 1, '{}', 'x', 'x')`);
    const states = await registry.states();
    expect(states.map((s) => [s.id, s.installed, s.active])).toEqual([
      ['s.e.catalogo', true, true],
      ['s.e.pedidos', true, false],
      ['s.e.cupones', true, false],
      ['s.e.viejo', true, false],
      ['s.e.quitado', false, false],
    ]);
    expect(await registry.isActive('s.e.quitado')).toBe(false);
    // A screen draws the settings form from the rules; a removed plugin has none.
    const catalogo = states.find((s) => s.id === 's.e.catalogo');
    expect(catalogo?.settings).toEqual(registry.manifest('s.e.catalogo')?.settings);
    expect(Array.isArray(catalogo?.services)).toBe(true);
    expect(states.find((s) => s.id === 's.e.quitado')).toMatchObject({ settings: {}, services: [] });
  });

  it('settings: validated, secrets sealed and never shown, kept when left out', async () => {
    const { db, registry, boxes } = await setup();
    expect(await registry.settings('s.e.cupones')).toEqual({ values: {}, secrets: { api_key: false } });
    await expect(registry.configure('s.e.cupones', { max: 99 })).rejects.toMatchObject({ code: 'validation_failed' });
    expect(boxes()).toBe(0);

    const view = await registry.configure('s.e.cupones', { max: 3, api_key: 'sk_test_123', intruso: 'x' });
    expect(view).toEqual({ values: { max: 3 }, secrets: { api_key: true } });
    const raw = await db.first<{ settings: string }>(`SELECT settings FROM ${STATES_TABLE} WHERE plugin_id = 's.e.cupones'`);
    expect(raw?.settings).not.toContain('sk_test_123');
    expect(raw?.settings).not.toContain('intruso');
    expect(await registry.secret('s.e.cupones', 'api_key')).toBe('sk_test_123');
    expect(await registry.setting('s.e.cupones', 'max')).toBe(3);

    // the secret is required, but already stored: leaving it out keeps it
    await registry.configure('s.e.cupones', { max: 4, api_key: '' });
    expect(await registry.secret('s.e.cupones', 'api_key')).toBe('sk_test_123');
    expect(await registry.setting('s.e.cupones', 'max')).toBe(4);
    await registry.configure('s.e.cupones', { api_key: 'sk_test_456', nota: null });
    expect(await registry.secret('s.e.cupones', 'api_key')).toBe('sk_test_456');
    expect(await registry.setting('s.e.cupones', 'max')).toBeNull();

    // configuring keeps the active flag; activating keeps the settings
    await registry.activate('s.e.catalogo');
    await registry.activate('s.e.pedidos');
    await registry.activate('s.e.cupones');
    await registry.configure('s.e.cupones', { max: 5 });
    expect(await registry.isActive('s.e.cupones')).toBe(true);
    await registry.deactivate('s.e.cupones');
    expect(await registry.secret('s.e.cupones', 'api_key')).toBe('sk_test_456');
  });

  it('a secret read as a setting (or the reverse) and unknown keys give nothing', async () => {
    const { db, registry } = await setup();
    expect(await registry.setting('s.e.cupones', 'api_key')).toBeNull();
    expect(await registry.secret('s.e.cupones', 'max')).toBeNull();
    expect(await registry.secret('s.e.cupones', 'nope')).toBeNull();
    expect(await registry.secret('s.e.cupones', 'api_key')).toBeNull();
    expect(await registry.setting('s.e.cupones', 'max')).toBeNull();
    await db.execute(`INSERT INTO ${STATES_TABLE} (plugin_id, version, active, settings, created_at, updated_at) VALUES ('s.e.pedidos', '1.0.0', 0, 'not json', 'x', 'x')`);
    expect(await registry.settings('s.e.pedidos')).toEqual({ values: {}, secrets: {} });
    await db.execute(`UPDATE ${STATES_TABLE} SET settings = '[1]' WHERE plugin_id = 's.e.pedidos'`);
    expect(await registry.settings('s.e.pedidos')).toEqual({ values: {}, secrets: {} });
    await expect(registry.settings('s.e.fantasma')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('a sealed secret moved to another setting does not open', async () => {
    const { db, registry } = await setup();
    await registry.configure('s.e.cupones', { api_key: 'sk_live_x' });
    const raw = await db.first<{ settings: string }>(`SELECT settings FROM ${STATES_TABLE} WHERE plugin_id = 's.e.cupones'`);
    const sealed = (JSON.parse(raw?.settings ?? '{}') as { api_key: string }).api_key;
    expect(await createSecretBox(KEY).open(sealed, 's.e.otro:api_key')).toBeNull();
  });
});
