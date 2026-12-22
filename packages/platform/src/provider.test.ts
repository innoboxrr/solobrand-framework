/** platformProvider is lazy (#7): an app without SOLOBRAND_* boots and serves; one with them still signs and sends. */
import { createApplication, fakeClock, type Logger } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import {
  PLATFORM_EVENT_EMITTED,
  PLATFORM_EVENTS_EXPIRED,
  SIGNATURE_HEADER,
  flushPlatformOutboxOf,
  platformExecutionToken,
  platformProvider,
  platformToken,
  verifyEventSignature,
  type EventOutbox,
  type OutboxEvent,
  type PlatformEventEmitted,
  type PlatformProviderOptions,
} from './index.js';

const KEY = 'whsec_0123456789abcdef0123456789abcdef';
const ENV = {
  SOLOBRAND_EVENTS_URL: 'https://events.solobrand.test/v1/events',
  SOLOBRAND_EVENTS_KEY: KEY,
  SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/',
  SOLOBRAND_APP_TOKEN: 'sbapp_live_SECRETTOKENVALUE',
};
const NOW = new Date('2026-11-28T12:00:00.000Z');

function recorder() {
  const lines: { level: string; message: string; context?: Record<string, unknown> }[] = [];
  const log =
    (level: string) =>
    (message: string, context?: Record<string, unknown>): void => {
      lines.push(context ? { level, message, context } : { level, message });
    };
  const logger: Logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
  return { lines, logger };
}

function memoryOutbox(): EventOutbox & { rows: Map<string, OutboxEvent> } {
  const rows = new Map<string, OutboxEvent>();
  return {
    rows,
    async save(e) {
      if (!rows.has(e.id)) rows.set(e.id, { ...e, attempts: 0 } as OutboxEvent);
    },
    async delivered(id) {
      rows.delete(id);
    },
    async retryLater() {},
    async failed() {},
    async due() {
      return [...rows.values()];
    },
  };
}

function execution() {
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  return { ctx, pending };
}

describe('platformProvider without SOLOBRAND_*', () => {
  it('boots, and emit does not throw nor send (dropped with a warning)', async () => {
    const { lines, logger } = recorder();
    const sent: string[] = [];
    const app = createApplication({ env: {}, logger, clock: fakeClock(NOW) });
    app.register(
      platformProvider({
        fetch: (async (u: RequestInfo | URL) => {
          sent.push(String(u));
          return new Response('{}');
        }) as typeof fetch,
      }),
    );
    await expect(app.boot()).resolves.toBeUndefined();
    const client = app.make(platformToken);
    await expect(client.events.emit({ type: 'lead.created', contact: { name: 'Ana' }, data: { x: 1 } })).resolves.toBeUndefined();
    await expect(client.events.sale.paid({ amount_minor: 100, currency: 'mxn' })).resolves.toBeUndefined();
    expect(sent).toEqual([]);
    // One warning per part (events, services), once per app.
    expect(lines.filter((l) => l.message === 'platform.not_configured').map((l) => l.context?.['part'])).toEqual(['events', 'services']);
    const dropped = lines.filter((l) => l.message === 'platform.event_dropped');
    expect(dropped).toHaveLength(2);
    expect(JSON.stringify(dropped)).not.toContain('Ana');
  });

  it('services and mail answer the env error instead of throwing', async () => {
    const app = createApplication({ env: { SOLOBRAND_APP_TOKEN: 'x' }, logger: recorder().logger });
    app.register(platformProvider());
    await app.boot();
    const client = app.make(platformToken);
    const r = await client.services.call('ai.text', {});
    expect(r).toMatchObject({ ok: false, error: { messageKey: 'platform.env_missing' } });
    expect(await client.mail.send({ to: 'a@b.co', subject: 's', text: 't' })).toMatchObject({ ok: false, error: { messageKey: 'platform.env_missing' } });
  });

  it('an app not linked to its CRM has no optional event on, even if the types var is there', async () => {
    const app = createApplication({ env: { SOLOBRAND_EVENTS_TYPES: 'user.registered' }, logger: recorder().logger });
    app.register(platformProvider());
    await app.boot();
    expect(app.make(platformToken).events.enabled('user.registered')).toBe(false);
  });

  it('a wrong var (http URL) also degrades instead of failing the boot', async () => {
    const app = createApplication({ env: { ...ENV, SOLOBRAND_SERVICES_URL: 'http://evil.test/x' }, logger: recorder().logger });
    app.register(platformProvider());
    await app.boot();
    expect(await app.make(platformToken).services.call('ai.text', {})).toMatchObject({ ok: false, error: { messageKey: 'platform.env_invalid' } });
  });

  it('keeps the event in the outbox when there is one, and the cron is a no-op until linked', async () => {
    const outbox = memoryOutbox();
    const app = createApplication({ env: {}, logger: recorder().logger });
    app.register(platformProvider({ outbox }));
    await app.boot();
    await app.make(platformToken).events.emit({ type: 'lead.created', data: {} });
    expect(outbox.rows.size).toBe(1);
    expect(await flushPlatformOutboxOf(app)).toEqual({ delivered: 0, retried: 0, failed: 0, expired: 0 });
    expect(outbox.rows.size).toBe(1);
  });

  it('strict: true keeps the boot check', async () => {
    const app = createApplication({ env: {} });
    app.register(platformProvider({ strict: true }));
    await expect(app.boot()).rejects.toMatchObject({ messageKey: 'platform.env_missing' });
  });
});

describe('platform.event_emitted: the same event, inside the app', () => {
  it('linked or not, what a listener reads is what leaves: with its id and without secrets; a wrong one is not told', async () => {
    for (const env of [{}, ENV]) {
      const { logger } = recorder();
      const app = createApplication({ env, logger, clock: fakeClock(NOW), providers: [platformProvider({ fetch: async () => new Response('{}') })] });
      await app.boot();
      const told: PlatformEventEmitted[] = [];
      app.events.on<PlatformEventEmitted>(PLATFORM_EVENT_EMITTED, (e) => void told.push(e));
      const scope = app.scope();
      const execution = { waitUntil() {} } as unknown as ExecutionContext;
      scope.instance(platformExecutionToken, execution);
      const { events } = scope.make(platformToken);
      await events.emit({ type: 'lead.created', data: { id: 1, password: 'x' }, contact: { email: 'a@example.test' } });
      await events.sale.paid({ amount_minor: 100, currency: 'MXN', order: 7 });
      await events.emit({ type: 'NOT VALID', data: {} });
      await app.make(platformToken).events.emit({ type: 'lead.created', id: 'mine', data: {} });
      expect(told.map((t) => [t.event.type, t.event.data, t.container === scope, t.execution === execution])).toEqual([
        ['lead.created', { id: 1 }, true, true],
        ['crm.sale.paid', { order: 7, amount_minor: 100, currency: 'MXN' }, true, true],
        ['lead.created', {}, false, false],
      ]);
      expect(told[0]?.event).toMatchObject({ id: expect.stringMatching(/^[0-9A-Z]{26}$/), occurredAt: NOW.toISOString(), contact: { email: 'a@example.test' } });
      expect(told[2]).toMatchObject({ event: { id: 'mine' }, execution: null });
    }
  });
});

describe('platformProvider with SOLOBRAND_*', () => {
  it('signs and sends, inside the waitUntil of the request scope that made the client', async () => {
    const calls: { url: string; headers: Headers; body: string }[] = [];
    const app = createApplication({ env: ENV, logger: recorder().logger, clock: fakeClock(NOW) });
    app.register(
      platformProvider({
        fetch: (async (u: RequestInfo | URL, init: RequestInit = {}) => {
          calls.push({ url: String(u), headers: new Headers(init.headers), body: String(init.body) });
          return new Response('', { status: 202 });
        }) as typeof fetch,
      }),
    );
    await app.boot();

    const first = execution();
    const req1 = app.scope();
    req1.instance(platformExecutionToken, first.ctx);
    const second = execution();
    const req2 = app.scope();
    req2.instance(platformExecutionToken, second.ctx);

    const c1 = req1.make(platformToken);
    expect(req1.make(platformToken)).toBe(c1);
    expect(req2.make(platformToken)).not.toBe(c1);

    await c1.events.emit({ type: 'lead.created', contact: { phone: '+5215512345678' }, data: { lead_id: 7 } });
    await req2.make(platformToken).events.emit({ type: 'visit.requested', data: {} });
    expect(first.pending).toHaveLength(1);
    expect(second.pending).toHaveLength(1);
    await Promise.all([...first.pending, ...second.pending]);

    // Two requests, two deliveries at once: whichever signs first arrives first.
    calls.sort((a, b) => a.body.length - b.body.length).reverse();
    expect(calls.map((c) => c.url)).toEqual([ENV.SOLOBRAND_EVENTS_URL, ENV.SOLOBRAND_EVENTS_URL]);
    const header = calls[0]?.headers.get(SIGNATURE_HEADER) ?? '';
    expect(await verifyEventSignature(KEY, header, calls[0]?.body ?? '', { now: NOW.getTime() / 1000 })).toBe(true);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({ type: 'lead.created', contact: { phone: '+5215512345678' }, data: { lead_id: 7 } });
  });

  it('a ctx getter receives the container the client is made from', async () => {
    const seen: unknown[] = [];
    const exec = execution();
    const app = createApplication({ env: ENV, logger: recorder().logger });
    app.register(
      platformProvider({
        ctx: (c) => {
          seen.push(c);
          return exec.ctx;
        },
        fetch: (async () => new Response('', { status: 202 })) as typeof fetch,
      }),
    );
    await app.boot();
    const scope = app.scope();
    await scope.make(platformToken).events.emit({ type: 'a.b', data: {} });
    expect(seen).toHaveLength(1);
    expect(exec.pending).toHaveLength(1);
  });

  it('flushPlatformOutboxOf sends what the outbox holds', async () => {
    const outbox = memoryOutbox();
    await outbox.save({ id: '01JDQX0000000000000000000A', type: 'lead.created', body: '{"id":"01JDQX0000000000000000000A","type":"lead.created","data":{}}' }, NOW);
    const sent: string[] = [];
    const app = createApplication({ env: ENV, logger: recorder().logger, clock: fakeClock(NOW) });
    app.register(platformProvider({ outbox }));
    await app.boot();
    const result = await flushPlatformOutboxOf(app, {
      fetch: (async (u: RequestInfo | URL) => {
        sent.push(String(u));
        return new Response('', { status: 202 });
      }) as typeof fetch,
    });
    expect(result).toEqual({ delivered: 1, retried: 0, failed: 0, expired: 0 });
    expect(sent).toEqual([ENV.SOLOBRAND_EVENTS_URL]);
    expect(outbox.rows.size).toBe(0);
  });

  it('flushPlatformOutboxOf on the app the cron just made: it boots it when an event is due, and only then', async () => {
    const run = async (first: () => Promise<unknown>, env: Record<string, unknown> = ENV) => {
      const outbox = memoryOutbox();
      await outbox.save({ id: 'e1', type: 'lead.created', body: '{}' }, NOW);
      const app = createApplication({ env: { ...env, DB: { prepare: () => ({ bind: () => ({ first }) }) } }, logger: recorder().logger, clock: fakeClock(NOW), providers: [platformProvider({ outbox })] });
      const { delivered } = await flushPlatformOutboxOf(app, { fetch: async () => new Response('', { status: 202 }) });
      return [delivered, app.booted];
    };
    expect(await run(async () => ({ due: 1 }))).toEqual([1, true]);
    expect(await run(async () => null)).toEqual([0, false]);
    expect(await run(() => Promise.reject(new Error('no such table: sb_platform_outbox')))).toEqual([0, false]);
    // It cannot tell: it looks.
    expect(await run(() => Promise.reject(new Error('internal error')))).toEqual([1, true]);
    // Not linked to SoloBrand: nowhere to send it, however due; D1 is asked only for what is old.
    expect(await run(async () => null, {})).toEqual([0, false]);
    expect(await run(async () => ({ due: 1 }), {})).toEqual([0, true]);
  });

  it('the owners are told how many events got too old: once, by mail, without failing the cron', async () => {
    const run = async (options: Partial<PlatformProviderOptions>, env: Record<string, unknown> = {}, mail = 200) => {
      let expired = 3;
      const outbox: EventOutbox = { ...memoryOutbox(), expire: async (before) => ({ count: before.getTime() < NOW.getTime() ? expired : 0, oldest: '2026-11-01T00:00:00.000Z' }), due: async () => [] };
      const mails: { to: string; subject: string; text: string }[] = [];
      const fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
        mails.push(JSON.parse(String(init?.body)) as (typeof mails)[number]);
        return Response.json(mail === 200 ? { ok: true, value: {} } : { ok: false, reason: 'no_credits' }, { status: mail });
      }) as typeof globalThis.fetch;
      const app = createApplication({ env: { ...ENV, APP_URL: 'https://shop.example.test', ...env }, locale: 'es', logger: recorder().logger, clock: fakeClock(NOW), providers: [platformProvider({ outbox, fetch, ...options })] });
      await app.boot();
      const told: unknown[] = [];
      app.events.on(PLATFORM_EVENTS_EXPIRED, (e) => void told.push(e));
      const result = await flushPlatformOutboxOf(app);
      expired = 0;
      await flushPlatformOutboxOf(app);
      return { result, mails, told };
    };
    const template = await run({}, { APP_MANAGERS: 'Ana@example.test, beto@example.test,' });
    expect(template.result).toMatchObject({ expired: 3 });
    expect(template.told).toEqual([{ count: 3, oldest: '2026-11-01', days: 3 }]);
    expect(template.mails.map((m) => m.to)).toEqual(['ana@example.test', 'beto@example.test']);
    expect(template.mails[0]).toMatchObject({ subject: 'Eventos de shop.example.test que no llegaron a tu CRM: 3', text: expect.stringContaining('El más antiguo es del: 2026-11-01') });
    // An app with its own roles says who; mail that fails, or a rule that throws, is only logged.
    expect((await run({ owners: async () => ['duena@example.test'], outboxMaxAgeDays: 30 }, {}, 402)).mails.map((m) => m.to)).toEqual(['duena@example.test']);
    expect((await run({ owners: () => Promise.reject(new Error('D1')) })).result).toMatchObject({ expired: 3 });
    // Not linked to the CRM: the data goes too, and nobody is written to on every tick.
    const loose = await run({}, { APP_MANAGERS: 'a@example.test', SOLOBRAND_EVENTS_URL: undefined, SOLOBRAND_EVENTS_KEY: undefined });
    expect([loose.result.expired, loose.mails, loose.told]).toEqual([3, [], []]);
    // No limit: nothing expires.
    expect((await run({ outboxMaxAgeDays: null }, { APP_MANAGERS: 'a@example.test' })).mails).toEqual([]);
  });

  it('flushPlatformOutboxOf without an outbox bound does nothing', async () => {
    const app = createApplication({ env: ENV });
    app.register(platformProvider());
    await app.boot();
    expect(await flushPlatformOutboxOf(app)).toEqual({ delivered: 0, retried: 0, failed: 0, expired: 0 });
  });
});

// Events need only SOLOBRAND_EVENTS_URL + SOLOBRAND_EVENTS_KEY; services and mail only
// SOLOBRAND_SERVICES_URL + SOLOBRAND_APP_TOKEN. One part missing never stops the other.
describe('the two parts of the env are independent', () => {
  const EVENTS_ONLY = { SOLOBRAND_EVENTS_URL: ENV.SOLOBRAND_EVENTS_URL, SOLOBRAND_EVENTS_KEY: KEY };
  const SERVICES_ONLY = { SOLOBRAND_SERVICES_URL: ENV.SOLOBRAND_SERVICES_URL, SOLOBRAND_APP_TOKEN: ENV.SOLOBRAND_APP_TOKEN };
  const capture = () => {
    const sent: { url: string; init?: RequestInit }[] = [];
    const fetch = (async (u: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(u), ...(init ? { init } : {}) });
      return Response.json({ ok: true, value: { text: 'hola' } });
    }) as typeof globalThis.fetch;
    return { sent, fetch };
  };

  it('with only the events vars, an event is signed and sent (no services vars needed)', async () => {
    const { sent, fetch } = capture();
    const app = createApplication({ env: EVENTS_ONLY, logger: recorder().logger, clock: fakeClock(NOW) });
    app.register(platformProvider({ fetch, retries: 0 }));
    await app.boot();
    const scope = app.scope();
    const { ctx, pending } = execution();
    scope.instance(platformExecutionToken, ctx);
    await scope.make(platformToken).events.emit({ type: 'lead.created', contact: { name: 'Ana', phone: '+5215512345678' }, data: { lead_id: 1 } });
    await Promise.all(pending);
    expect(sent.map((c) => c.url)).toEqual([ENV.SOLOBRAND_EVENTS_URL]);
    const headers = new Headers(sent[0]?.init?.headers);
    expect(await verifyEventSignature(KEY, headers.get(SIGNATURE_HEADER) ?? '', String(sent[0]?.init?.body), { now: NOW.getTime() / 1000 })).toBe(true);
  });

  it('with only the events vars, services and mail answer platform.env_missing naming the services vars', async () => {
    const { sent, fetch } = capture();
    const app = createApplication({ env: EVENTS_ONLY, logger: recorder().logger });
    app.register(platformProvider({ fetch }));
    await app.boot();
    const client = app.make(platformToken);
    const r = await client.services.call('ai.text', {});
    expect(r).toMatchObject({ ok: false, error: { messageKey: 'platform.env_missing', params: { missing: 'SOLOBRAND_SERVICES_URL, SOLOBRAND_APP_TOKEN' } } });
    expect(await client.mail.send({ to: 'a@b.co', subject: 's', text: 't' })).toMatchObject({ ok: false, error: { messageKey: 'platform.env_missing' } });
    expect(sent).toEqual([]);
  });

  it('with only the events vars, the cron delivers the outbox', async () => {
    const outbox = memoryOutbox();
    await outbox.save({ id: '01JDQX0000000000000000000B', type: 'lead.created', body: '{"id":"01JDQX0000000000000000000B","type":"lead.created","data":{}}' }, NOW);
    const app = createApplication({ env: EVENTS_ONLY, logger: recorder().logger, clock: fakeClock(NOW) });
    app.register(platformProvider({ outbox }));
    await app.boot();
    const sent: string[] = [];
    const result = await flushPlatformOutboxOf(app, {
      fetch: (async (u: RequestInfo | URL) => {
        sent.push(String(u));
        return new Response('', { status: 202 });
      }) as typeof fetch,
    });
    expect(result).toEqual({ delivered: 1, retried: 0, failed: 0, expired: 0 });
    expect(sent).toEqual([ENV.SOLOBRAND_EVENTS_URL]);
  });

  it('with only the services vars, services answer and events wait in the outbox', async () => {
    const { sent, fetch } = capture();
    const outbox = memoryOutbox();
    const app = createApplication({ env: SERVICES_ONLY, logger: recorder().logger, clock: fakeClock(NOW) });
    app.register(platformProvider({ fetch, outbox }));
    await app.boot();
    const scope = app.scope();
    const { ctx, pending } = execution();
    scope.instance(platformExecutionToken, ctx);
    const client = scope.make(platformToken);
    expect(await client.services.call('ai.text', { prompt: 'x' })).toEqual({ ok: true, value: { text: 'hola' } });
    await client.events.emit({ type: 'lead.created', data: {} });
    await Promise.all(pending);
    expect(sent.map((c) => c.url)).toEqual([`${ENV.SOLOBRAND_SERVICES_URL.replace(/\/+$/, '')}/ai.text`]);
    expect(outbox.rows.size).toBe(1);
    expect(await flushPlatformOutboxOf(app)).toEqual({ delivered: 0, retried: 0, failed: 0, expired: 0 });
  });

  it('a wrong events var degrades only the events', async () => {
    const { sent, fetch } = capture();
    const app = createApplication({ env: { ...ENV, SOLOBRAND_EVENTS_URL: 'http://evil.test/x' }, logger: recorder().logger });
    app.register(platformProvider({ fetch }));
    await app.boot();
    const client = app.make(platformToken);
    await client.events.emit({ type: 'lead.created', data: {} });
    expect(await client.services.call('ai.text', {})).toMatchObject({ ok: true });
    expect(sent.map((c) => c.url)).not.toContain('http://evil.test/x');
  });
});
