/** AUD-05: the delivery budget fits in waitUntil, and the durable outbox (real SQLite, the table from the platform migration). */
import { DatabaseSync } from 'node:sqlite';
import { createApplication, fakeClock, type FakeClock, type Logger } from '@solobrand/core';
import { createSchema, type Database, type Primitive, type Row } from '@solobrand/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DELIVERY_BUDGET_MS,
  MAX_DELIVERY_BUDGET_MS,
  MAX_OUTBOX_ATTEMPTS,
  OUTBOX_TABLE,
  createPlatformClient,
  databaseOutbox,
  flushPlatformOutbox,
  outboxDelayMs,
  planDelivery,
  platformMigrations,
  platformProvider,
  platformToken,
  verifyEventSignature,
  type EventOutbox,
  SIGNATURE_HEADER,
} from './index.js';

const KEY = 'whsec_0123456789abcdef0123456789abcdef';
const ENV = {
  SOLOBRAND_EVENTS_URL: 'https://events.solobrand.test/v1/events',
  SOLOBRAND_EVENTS_KEY: KEY,
  SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/',
  SOLOBRAND_APP_TOKEN: 'sbapp_live_SECRETTOKENVALUE',
};
const NOW = new Date('2026-11-28T12:00:00.000Z');

afterEach(() => vi.restoreAllMocks());

function sqlite(): Pick<Database, 'execute' | 'select'> & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  const schema = createSchema();
  for (const m of platformMigrations) m.up(schema);
  for (const sql of schema.toSql()) raw.exec(sql);
  const bind = (params: readonly Primitive[]) => params.map((p) => (typeof p === 'boolean' ? Number(p) : p));
  return {
    raw,
    async select<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return raw.prepare(sql).all(...bind(params)) as unknown as T[];
    },
    async execute(sql: string, params: readonly Primitive[] = []) {
      const r = raw.prepare(sql).run(...bind(params));
      return { changes: Number(r.changes), lastRowId: r.lastInsertRowid === undefined ? null : Number(r.lastInsertRowid) };
    },
  };
}

type Reply = Response | Error;

function setup(replies: Reply[], outbox?: EventOutbox, clock: FakeClock = fakeClock(NOW)) {
  const calls: { headers: Headers; body: string }[] = [];
  const lines: { level: string; message: string; context?: Record<string, unknown> }[] = [];
  const pending: Promise<unknown>[] = [];
  const queue = [...replies];
  const fetchMock = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ headers: new Headers(init.headers), body: String(init.body) });
    const r = queue.shift() ?? new Response('', { status: 202 });
    if (r instanceof Error) throw r;
    return r;
  }) as typeof fetch;
  const log = (level: string) => (message: string, context?: Record<string, unknown>) => void lines.push({ level, message, ...(context ? { context } : {}) });
  const logger: Logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  const options = { fetch: fetchMock, logger, clock, sleep: async () => undefined };
  const client = createPlatformClient(ENV, ctx, { ...options, ...(outbox ? { outbox } : {}) });
  return { client, calls, lines, clock, options, queue, settle: () => Promise.all(pending) };
}

const rows = (db: { raw: DatabaseSync }) =>
  db.raw.prepare(`SELECT event_id, type, body, attempts, next_attempt_at, last_error, failed_at FROM ${OUTBOX_TABLE} ORDER BY id`).all() as {
    event_id: string;
    type: string;
    body: string;
    attempts: number;
    next_attempt_at: number;
    last_error: string | null;
    failed_at: string | null;
  }[];

describe('delivery budget (AUD-05)', () => {
  it('the default plan fits in waitUntil: 4 attempts, worst case ≤ 25 s (was 4 × 10 s + 1.75 s = 41.75 s)', () => {
    const plan = planDelivery();
    expect(plan.attempts).toBe(4);
    expect(plan.backoffs).toEqual([250, 500, 1000]);
    expect(plan.worstCaseMs).toBeLessThanOrEqual(DEFAULT_DELIVERY_BUDGET_MS);
    expect(plan.worstCaseMs).toBeLessThan(25_000);
    expect(plan.attemptTimeoutMs).toBeLessThan(10_000);
  });

  it.each([
    { retries: 10, backoffMs: 1_000 },
    { retries: 3, backoffMs: 250, timeoutMs: 60_000, deliveryBudgetMs: 120_000 },
    { retries: 50, backoffMs: 0, timeoutMs: 30_000 },
    { retries: 2, deliveryBudgetMs: 500 },
  ])('any options stay under the 25 s ceiling: %j', (options) => {
    const plan = planDelivery(options);
    expect(plan.worstCaseMs).toBeLessThanOrEqual(MAX_DELIVERY_BUDGET_MS);
    expect(plan.attempts).toBeGreaterThanOrEqual(1);
    expect(plan.backoffs).toHaveLength(plan.attempts - 1);
  });

  it('each attempt really uses the capped timeout', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const t = setup([0, 1, 2, 3].map(() => new Response('', { status: 503 })));
    await t.client.events.emit({ type: 'x.y', data: {} });
    await t.settle();
    const ms = spy.mock.calls.map((c) => c[0]);
    expect(ms).toHaveLength(4);
    const plan = planDelivery();
    for (const m of ms) expect(m).toBe(plan.attemptTimeoutMs);
    expect(ms.reduce((a, b) => a + b, 0) + 1750).toBeLessThanOrEqual(25_000);
  });
});

describe('durable outbox (AUD-05)', () => {
  it('the migration creates the table; a row is written BEFORE the first attempt and removed once delivered', async () => {
    const db = sqlite();
    let seenAtFetch: number | null = null;
    const outbox = databaseOutbox(db);
    let done: Promise<unknown> = Promise.resolve();
    const ctx = { waitUntil: (p: Promise<unknown>) => void (done = p), passThroughOnException() {} } as unknown as ExecutionContext;
    const client = createPlatformClient(ENV, ctx, {
      clock: fakeClock(NOW),
      sleep: async () => undefined,
      outbox,
      // Look at the table at the moment the request leaves.
      fetch: (async () => {
        seenAtFetch = rows(db).length;
        return new Response('', { status: 202 });
      }) as typeof fetch,
    });
    await client.events.emit({ type: 'crm.sale.paid', id: 'sale-1', data: { amount_minor: 100 } });
    await done;
    expect(seenAtFetch).toBe(1);
    expect(rows(db)).toEqual([]);
  });

  it('an outage longer than the retries keeps the event; the cron flush delivers it later with the same id and body', async () => {
    const db = sqlite();
    const outbox = databaseOutbox(db);
    const t = setup([0, 1, 2, 3].map(() => new Response('', { status: 503 })), outbox);
    await t.client.events.emit({ type: 'crm.sale.paid', id: 'sale-2', contact: { email: 'ana@example.com' }, data: { amount_minor: 1999, currency: 'MXN' } });
    await t.settle();
    const [kept] = rows(db);
    expect(kept).toMatchObject({ event_id: 'sale-2', type: 'crm.sale.paid', attempts: 4, last_error: 'status_503', failed_at: null });
    expect(kept!.next_attempt_at).toBe(NOW.getTime() + outboxDelayMs(1));
    expect(t.lines.some((l) => l.message === 'platform.event_queued')).toBe(true);
    expect(t.lines.some((l) => l.message === 'platform.event_failed')).toBe(false);
    // Nothing in the logs but type/id/why.
    expect(JSON.stringify(t.lines)).not.toMatch(/ana@example\.com|1999/);

    // Not due yet: the cron sends nothing.
    const early = await flushPlatformOutbox(ENV, { ...t.options, outbox });
    expect(early).toEqual({ delivered: 0, retried: 0, failed: 0, expired: 0 });
    expect(t.calls).toHaveLength(4);

    // Due, SoloBrand still down: rescheduled with a longer wait.
    t.clock.advance(outboxDelayMs(1));
    t.queue.push(new TypeError('network'));
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toEqual({ delivered: 0, retried: 1, failed: 0, expired: 0 });
    expect(rows(db)[0]).toMatchObject({ attempts: 5, last_error: 'error_TypeError', next_attempt_at: t.clock.now().getTime() + outboxDelayMs(5) });

    // Due again, SoloBrand is back.
    t.clock.advance(outboxDelayMs(5));
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toEqual({ delivered: 1, retried: 0, failed: 0, expired: 0 });
    expect(rows(db)).toEqual([]);
    const sent = t.calls.at(-1)!;
    expect(sent.headers.get('Idempotency-Key')).toBe('sale-2');
    expect(sent.body).toBe(t.calls[0]!.body);
    expect(await verifyEventSignature(KEY, sent.headers.get(SIGNATURE_HEADER), sent.body, { now: Math.floor(t.clock.now().getTime() / 1000) })).toBe(true);
  });

  it('keyed by event id: the same event emitted twice is one row', async () => {
    const db = sqlite();
    const outbox = databaseOutbox(db);
    await outbox.save({ id: 'e-1', type: 'a.b', body: '{}' }, NOW);
    await outbox.save({ id: 'e-1', type: 'a.b', body: '{"other":1}' }, NOW);
    expect(rows(db)).toHaveLength(1);
    expect(rows(db)[0]!.body).toBe('{}');
  });

  it('a 4xx is never retried: kept with failed_at, logged, and the cron skips it', async () => {
    const db = sqlite();
    const outbox = databaseOutbox(db);
    const t = setup([new Response('', { status: 400 })], outbox);
    await t.client.events.emit({ type: 'a.b', id: 'bad-1', data: {} });
    await t.settle();
    expect(rows(db)[0]).toMatchObject({ event_id: 'bad-1', attempts: 1, last_error: 'status_400', failed_at: NOW.toISOString() });
    expect(t.lines.some((l) => l.message === 'platform.event_failed')).toBe(true);
    t.clock.advance(24 * 3600 * 1000);
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toEqual({ delivered: 0, retried: 0, failed: 0, expired: 0 });
  });

  it(`after ${MAX_OUTBOX_ATTEMPTS} attempts the event is marked failed, not retried forever`, async () => {
    const db = sqlite();
    const outbox = databaseOutbox(db);
    await outbox.save({ id: 'old-1', type: 'a.b', body: '{}' }, NOW);
    await outbox.retryLater('old-1', MAX_OUTBOX_ATTEMPTS - 1, NOW, 'status_503');
    const t = setup([new Response('', { status: 503 })], outbox);
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toEqual({ delivered: 0, retried: 0, failed: 1, expired: 0 });
    expect(rows(db)[0]).toMatchObject({ attempts: MAX_OUTBOX_ATTEMPTS, failed_at: NOW.toISOString() });
  });

  it('a broken outbox never loses the attempt: the event is still delivered and the problem logged', async () => {
    const broken: EventOutbox = {
      save: async () => {
        throw new Error('D1 down');
      },
      delivered: async () => undefined,
      retryLater: async () => undefined,
      failed: async () => undefined,
      due: async () => [],
    };
    const t = setup([], broken);
    await t.client.events.emit({ type: 'a.b', data: {} });
    await t.settle();
    expect(t.calls).toHaveLength(1);
    expect(t.lines.find((l) => l.message === 'platform.outbox_failed')?.context).toMatchObject({ step: 'save', error: 'Error' });
  });

  it('a failing outbox update is logged, not thrown', async () => {
    const outbox: EventOutbox = {
      save: async () => undefined,
      delivered: async () => {
        throw new Error('D1 down');
      },
      retryLater: async () => undefined,
      failed: async () => undefined,
      due: async () => [],
    };
    const t = setup([], outbox);
    await t.client.events.emit({ type: 'a.b', data: {} });
    await t.settle();
    expect(t.lines.find((l) => l.message === 'platform.outbox_failed')?.context).toMatchObject({ step: 'update' });
  });

  it('what was kept too long is not sent: its body is erased, its trace stays, and it is counted once; the limit is the app’s', async () => {
    const clock = fakeClock(NOW);
    const db = sqlite();
    const outbox = databaseOutbox(db);
    const kept = (id: string, days: number): Promise<void> => outbox.save({ id, type: 'a.b', body: `{"id":"${id}"}` }, new Date(NOW.getTime() - days * 86_400_000));
    await kept('old-2', 30);
    await kept('old-1', 3.1);
    await kept('new-1', 2.9);
    const t = setup([], outbox, clock);
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toEqual({ delivered: 1, retried: 0, failed: 0, expired: 2 });
    expect(t.calls).toHaveLength(1);
    expect(t.lines.find((l) => l.message === 'platform.events_expired')?.context).toEqual({ count: 2, oldest: new Date(NOW.getTime() - 30 * 86_400_000).toISOString(), days: 3 });
    expect(rows(db)).toMatchObject([
      { event_id: 'old-2', type: 'a.b', body: '', last_error: 'expired', failed_at: NOW.toISOString() },
      { event_id: 'old-1', type: 'a.b', body: '', last_error: 'expired' },
    ]);
    // They are not sent later either, nor told again.
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox, maxAgeDays: null })).toEqual({ delivered: 0, retried: 0, failed: 0, expired: 0 });
    await kept('old-3', 30);
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox, maxAgeDays: null })).toMatchObject({ delivered: 1, expired: 0 });
    for (const wrong of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) await expect(flushPlatformOutbox(ENV, { ...t.options, outbox, maxAgeDays: wrong })).rejects.toThrow('maxAgeDays');
  });

  it('one that SoloBrand refused loses its data after the same time, and keeps why; it is not counted as expired', async () => {
    const clock = fakeClock(NOW);
    const db = sqlite();
    const outbox = databaseOutbox(db);
    await outbox.save({ id: 'bad', type: 'a.b', body: '{"contact":"x"}' }, NOW);
    const t = setup([new Response('', { status: 422 })], outbox, clock);
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toMatchObject({ failed: 1 });
    clock.advance(2 * 86_400_000);
    await flushPlatformOutbox(ENV, { ...t.options, outbox });
    expect(rows(db)).toMatchObject([{ body: '{"contact":"x"}', last_error: 'status_422' }]);
    clock.advance(86_400_001);
    expect(await flushPlatformOutbox(ENV, { ...t.options, outbox })).toMatchObject({ expired: 0 });
    expect(rows(db)).toMatchObject([{ event_id: 'bad', body: '', last_error: 'status_422', failed_at: NOW.toISOString() }]);
  });

  it('outboxDelayMs grows and is capped at an hour', () => {
    expect(outboxDelayMs(1)).toBe(60_000);
    expect(outboxDelayMs(2)).toBe(120_000);
    expect(outboxDelayMs(30)).toBe(3_600_000);
  });
});

describe('platformProvider({ outbox })', () => {
  it.each(['instance', 'factory'] as const)('uses the outbox given as an %s', async (form) => {
    const db = sqlite();
    const outbox = databaseOutbox(db);
    const seen: number[] = [];
    const pending: Promise<unknown>[] = [];
    const app = createApplication({ env: ENV });
    app.register(
      platformProvider({
        ctx: () => ({ waitUntil: (p: Promise<unknown>) => pending.push(p) }) as unknown as ExecutionContext,
        outbox: form === 'instance' ? outbox : (a) => (a === app ? outbox : databaseOutbox(sqlite())),
        fetch: (async () => {
          seen.push(rows(db).length);
          return new Response('', { status: 202 });
        }) as typeof fetch,
      }),
    );
    await app.boot();
    await app.make(platformToken).events.emit({ type: 'a.b', data: {} });
    await Promise.all(pending);
    expect(seen).toEqual([1]);
    expect(rows(db)).toEqual([]);
  });
});
