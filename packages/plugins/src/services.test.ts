/** P24-113: a plugin calls only the SoloBrand services it declares, only while active, tagged with its id. */
import { AppError, err, fakeClock, ok, type Container } from '@solobrand/core';
import { createDatabase, createMigrator } from '@solobrand/db';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import { createValidator } from '@solobrand/validation';
import { describe, expect, it } from 'vitest';
import { createSqliteD1 } from '../../testing/src/sqlite-d1.js';
import { pluginsMessages } from './messages.js';
import { pluginsToken } from './provider.js';
import { createPluginRegistry, createPluginStatesTable, PLUGIN_FREE_SERVICES, type LinkedServices } from './registry.js';
import { plugin } from './resolve.test.js';
import { createSecretBox } from './secrets.js';
import { forgetLinkedServices, parseLinkedServices, platformLinkedServices, pluginServices } from './services.js';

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
    expect(await s.call('operations.get', { operation_id: 1 })).toEqual({ ok: true, value: { text: 'hi' } }); // free for a plugin with services
    calls.length = 0;
    expect(calls).toEqual([]);
    for (const l of ['es', 'en'] as const) expect(pluginsMessages[l]['plugins.errors.service_undeclared']).toContain('{service}');
  });
});

describe('linked services (P24-114)', () => {
  const quota = { calls_per_month: 1000, calls_used: 12, credits_per_month: null, credits_used: 40 };

  async function withLinked(answer: () => Promise<LinkedServices | null>, serviceName?: (s: string) => { es: string; en: string } | null) {
    const db = createDatabase(createSqliteD1());
    await createMigrator(db, [createPluginStatesTable]).migrate();
    const asked: boolean[] = [];
    const registry = createPluginRegistry([plugin('s.e.ai-search', { services: ['ai.chat', 'ai.embed', 'operations.get'] }), plugin('s.e.catalogo')], {
      db,
      validator: createValidator(),
      clock: fakeClock(new Date('2026-12-09T10:00:00Z')),
      secrets: () => createSecretBox('k'.repeat(48)),
      linked: async (fresh) => {
        asked.push(fresh);
        return answer();
      },
      ...(serviceName === undefined ? {} : { serviceName }),
    });
    return { registry, asked };
  }

  it('refuses to turn on a plugin whose services are not all linked, naming the missing one', async () => {
    const { registry, asked } = await withLinked(async () => ({ services: ['ai.chat'], quotas: { 'ai.chat': quota } }));
    // No names known: the text counts, never shows an id; `services` keeps the ids for a screen.
    await expect(registry.activate('s.e.ai-search')).rejects.toMatchObject({ code: 'invalid_state', messageKey: 'plugins.errors.service_unlinked_unnamed', params: { id: 's.e.ai-search', services: 'ai.embed', count: 1 } });
    expect(asked).toEqual([true]);
    await registry.activate('s.e.catalogo'); // no services: SoloBrand is not asked
    expect(asked).toEqual([true]);
    const states = await registry.states();
    expect(states.find((s) => s.id === 's.e.ai-search')).toMatchObject({ active: false, servicesLinked: false, servicesMissing: ['ai.embed'], serviceQuotas: { 'ai.chat': quota, 'ai.embed': null, 'operations.get': null } });
    expect(states.find((s) => s.id === 's.e.catalogo')).toMatchObject({ active: true, servicesLinked: true, servicesMissing: [], serviceQuotas: {} });
    expect(asked).toEqual([true, false]);
    for (const l of ['es', 'en'] as const) {
      expect(pluginsMessages[l]['plugins.errors.service_unlinked']).toContain(`{services_${l}}`);
      expect(pluginsMessages[l]['plugins.errors.service_unlinked_unnamed']).not.toContain('{services');
    }
  });

  it('with the names the app gives, the text names the services for people, never by id', async () => {
    const names: Record<string, { es: string; en: string }> = { 'ai.embed': { es: 'Búsqueda por significado', en: 'Meaning search' } };
    const { registry } = await withLinked(async () => ({ services: ['ai.chat'], quotas: {} }), (s) => names[s] ?? null);
    const caught = await registry.activate('s.e.ai-search').then(() => null, (e: unknown) => e);
    expect(caught).toMatchObject({ messageKey: 'plugins.errors.service_unlinked', params: { services: 'ai.embed', services_es: 'Búsqueda por significado', services_en: 'Meaning search' } });
  });

  it('turns it on once every service is linked', async () => {
    const { registry } = await withLinked(async () => ({ services: ['ai.chat', 'ai.embed'], quotas: {} }));
    await registry.activate('s.e.ai-search');
    expect((await registry.states())[0]).toMatchObject({ active: true, servicesLinked: true, serviceQuotas: { 'ai.chat': null, 'ai.embed': null, 'operations.get': null } });
  });

  it('operations.get is free: never missing, even when declared and not linked', async () => {
    const { registry } = await withLinked(async () => ({ services: ['ai.chat', 'ai.embed'], quotas: {} }));
    expect(PLUGIN_FREE_SERVICES).toEqual(['operations.get']);
    await registry.activate('s.e.ai-search');
    expect((await registry.states())[0]).toMatchObject({ servicesLinked: true, servicesMissing: [] });
  });

  it('when SoloBrand cannot be asked, lets it through and reports servicesLinked null', async () => {
    const { registry } = await withLinked(async () => {
      throw new Error('down');
    });
    await registry.activate('s.e.ai-search');
    expect((await registry.states())[0]).toMatchObject({ active: true, servicesLinked: null, servicesMissing: [] });
  });

  it('platformLinkedServices: reads services.linked, caches it a minute, asks again when fresh', async () => {
    forgetLinkedServices();
    let calls = 0;
    let answer: unknown = ok({ services: ['ai.chat', 7], quotas: { 'ai.chat': { calls_per_month: 1000, calls_used: 12, credits_used: 40 }, 'ai.bad': 'x' } });
    const platform = { services: { call: async (service: string) => (calls++, expect(service).toBe('services.linked'), answer) } } as unknown as PlatformClient;
    const container = { has: (t: unknown) => t === platformToken, make: ((t: unknown) => (t === platformToken ? platform : null)) as Container['make'] };
    expect(await platformLinkedServices(container, false)).toEqual({ services: ['ai.chat'], quotas: { 'ai.chat': quota } });
    await platformLinkedServices(container, false);
    expect(calls).toBe(1);
    answer = err(new AppError('unavailable'));
    expect(await platformLinkedServices(container, true)).toBeNull();
    expect(calls).toBe(2);
    expect(await platformLinkedServices({ has: () => false, make: (() => null) as Container['make'] }, true)).toBeNull();
    forgetLinkedServices();
  });

  it('parseLinkedServices tolerates a missing or odd answer', () => {
    expect(parseLinkedServices(null)).toEqual({ services: [], quotas: {} });
    expect(parseLinkedServices({ services: 'x', quotas: [] })).toEqual({ services: [], quotas: {} });
    expect(parseLinkedServices({ services: ['a'], quotas: { a: { calls_per_month: -1, calls_used: 'x' } } })).toEqual({ services: ['a'], quotas: { a: { calls_per_month: null, calls_used: 0, credits_per_month: null, credits_used: 0 } } });
  });
});
