/** P24-113: a plugin calls only the SoloBrand services it declares, only while active, tagged with its id. */
import { fakeClock, ok, type Container } from '@solobrand/core';
import { createDatabase, createMigrator } from '@solobrand/db';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import { createValidator } from '@solobrand/validation';
import { describe, expect, it } from 'vitest';
import { createSqliteD1 } from '../../testing/src/sqlite-d1.js';
import { pluginsMessages } from './messages.js';
import { pluginsToken } from './provider.js';
import { createPluginRegistry, createPluginStatesTable } from './registry.js';
import { plugin } from './resolve.test.js';
import { createSecretBox } from './secrets.js';
import { pluginServices } from './services.js';

async function setup() {
  const db = createDatabase(createSqliteD1());
  await createMigrator(db, [createPluginStatesTable]).migrate();
  const registry = createPluginRegistry([plugin('s.e.ai-search', { services: ['ai.chat'] })], {
    db,
    validator: createValidator(),
    clock: fakeClock(new Date('2026-12-09T10:00:00Z')),
    secrets: () => createSecretBox('k'.repeat(48)),
  });
  const calls: { service: string; options: unknown }[] = [];
  const platform = {
    services: {
      call: async (service: string, _input: unknown, options: unknown) => {
        calls.push({ service, options });
        return ok({ text: 'hi' });
      },
      wait: async () => ok({ done: true }),
    },
  } as unknown as PlatformClient;
  const container = {
    make: ((t: unknown) => {
      if (t === pluginsToken) return registry;
      if (t === platformToken) return platform;
      throw new Error('unexpected token');
    }) as Container['make'],
  };
  return { registry, calls, container };
}

describe('pluginServices', () => {
  it('a declared service of an active plugin goes through, tagged plugin:<id>', async () => {
    const { registry, calls, container } = await setup();
    await registry.activate('s.e.ai-search');
    const r = await pluginServices(container, 's.e.ai-search').call('ai.chat', { q: 'x' }, { idempotencyKey: 'k1' });
    expect(r).toEqual({ ok: true, value: { text: 'hi' } });
    expect(calls).toEqual([{ service: 'ai.chat', options: { idempotencyKey: 'k1', caller: 'plugin:s.e.ai-search' } }]);
    expect(await pluginServices(container, 's.e.ai-search').wait('op1')).toEqual({ ok: true, value: { done: true } });
  });

  it('undeclared service, inactive plugin, unknown plugin: an error, SoloBrand never called', async () => {
    const { registry, calls, container } = await setup();
    const s = pluginServices(container, 's.e.ai-search');
    expect(await s.call('ai.chat', {})).toMatchObject({ ok: false, error: { code: 'invalid_state', messageKey: 'plugins.errors.service_inactive' } });
    expect(await s.wait('op1')).toMatchObject({ ok: false, error: { messageKey: 'plugins.errors.service_inactive' } });
    await registry.activate('s.e.ai-search');
    expect(await s.call('ai.image', {})).toMatchObject({ ok: false, error: { code: 'forbidden', messageKey: 'plugins.errors.service_undeclared', params: { service: 'ai.image' } } });
    expect(await pluginServices(container, 's.e.ghost').call('ai.chat', {})).toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(calls).toEqual([]);
    for (const l of ['es', 'en'] as const) expect(pluginsMessages[l]['plugins.errors.service_undeclared']).toContain('{service}');
  });
});
