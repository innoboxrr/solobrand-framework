/** platformProvider is lazy (#7): an app without SOLOBRAND_* boots and serves; one with them still signs and sends. */
import { createApplication, fakeClock, type Logger } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import {
  SIGNATURE_HEADER,
  flushPlatformOutboxOf,
  platformExecutionToken,
  platformProvider,
  platformToken,
  verifyEventSignature,
  type EventOutbox,
  type OutboxEvent,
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
    expect(lines.filter((l) => l.message === 'platform.not_configured')).toHaveLength(1);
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

  it('a wrong var (http URL) also degrades instead of failing the boot', async () => {
    const app = createApplication({ env: { ...ENV, SOLOBRAND_EVENTS_URL: 'http://evil.test/x' }, logger: recorder().logger });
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
    expect(await flushPlatformOutboxOf(app)).toEqual({ delivered: 0, retried: 0, failed: 0 });
    expect(outbox.rows.size).toBe(1);
  });

  it('strict: true keeps the boot check', async () => {
    const app = createApplication({ env: {} });
    app.register(platformProvider({ strict: true }));
    await expect(app.boot()).rejects.toMatchObject({ messageKey: 'platform.env_missing' });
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
    expect(result).toEqual({ delivered: 1, retried: 0, failed: 0 });
    expect(sent).toEqual([ENV.SOLOBRAND_EVENTS_URL]);
    expect(outbox.rows.size).toBe(0);
  });

  it('flushPlatformOutboxOf without an outbox bound does nothing', async () => {
    const app = createApplication({ env: ENV });
    app.register(platformProvider());
    await app.boot();
    expect(await flushPlatformOutboxOf(app)).toEqual({ delivered: 0, retried: 0, failed: 0 });
  });
});
