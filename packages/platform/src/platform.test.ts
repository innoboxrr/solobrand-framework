import { createApplication, fakeClock, type Logger } from '@solobrand/core';
import type { Mailer } from '@solobrand/auth';
import { describe, expect, it, vi } from 'vitest';
import {
  createPlatformClient,
  platformMailer,
  platformMessages,
  platformProvider,
  platformToken,
  readPlatformEnv,
  saleEvents,
  signEvent,
  verifyEventSignature,
  parseSignatureHeader,
  scrubData,
  ulid,
  ULID_PATTERN,
  SIGNATURE_HEADER,
  type PlatformClient,
  type PlatformClientOptions,
} from './index.js';

const KEY = 'whsec_0123456789abcdef0123456789abcdef';
const ENV = {
  SOLOBRAND_EVENTS_URL: 'https://events.solobrand.test/v1/events',
  SOLOBRAND_EVENTS_KEY: KEY,
  SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/',
  SOLOBRAND_APP_TOKEN: 'sbapp_live_SECRETTOKENVALUE',
};
const NOW = new Date('2026-11-28T12:00:00.000Z');

interface Call {
  url: string;
  init: RequestInit;
  headers: Headers;
  body: string;
}

type Reply = Response | Error | (() => Response);

function harness(replies: Reply[] = [], options: PlatformClientOptions = {}, env: Record<string, unknown> = ENV) {
  const calls: Call[] = [];
  const lines: { level: string; message: string; context?: Record<string, unknown> }[] = [];
  const pending: Promise<unknown>[] = [];
  const sleeps: number[] = [];
  const queue = [...replies];
  const fetchMock = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init, headers: new Headers(init.headers), body: String(init.body) });
    const r = queue.shift() ?? new Response('{}', { status: 200 });
    if (r instanceof Error) throw r;
    return typeof r === 'function' ? r() : r;
  }) as typeof fetch;
  const log =
    (level: string) =>
    (message: string, context?: Record<string, unknown>): void => {
      lines.push(context ? { level, message, context } : { level, message });
    };
  const logger: Logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') };
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  const client = createPlatformClient(env, ctx, {
    fetch: fetchMock,
    logger,
    clock: fakeClock(NOW),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    ...options,
  });
  return { client, calls, lines, pending, sleeps, flush: () => Promise.all(pending), logText: () => JSON.stringify(lines) };
}

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('env', () => {
  it('lists every missing name at once, never values', () => {
    expect(() => readPlatformEnv({ SOLOBRAND_EVENTS_KEY: KEY })).toThrowError(/SOLOBRAND_EVENTS_URL, SOLOBRAND_SERVICES_URL, SOLOBRAND_APP_TOKEN/);
    try {
      readPlatformEnv({ SOLOBRAND_EVENTS_KEY: KEY, SOLOBRAND_APP_TOKEN: '  ' });
    } catch (e) {
      expect(e).toMatchObject({ code: 'internal', messageKey: 'platform.env_missing', params: { missing: 'SOLOBRAND_EVENTS_URL, SOLOBRAND_SERVICES_URL, SOLOBRAND_APP_TOKEN' } });
      expect(String((e as Error).message)).not.toContain(KEY);
    }
  });
  it('createPlatformClient throws at once on missing env', () => {
    expect(() => createPlatformClient({}, {} as ExecutionContext)).toThrowError(/missing Worker env/);
  });
  it.each([
    ['http://events.solobrand.test', /must be https/],
    ['https://user:pw@events.solobrand.test', /credentials/],
    ['https://events.solobrand.test/?x=1', /query/],
    ['not a url', /not a URL/],
  ])('refuses SOLOBRAND_EVENTS_URL=%s', (url, msg) => {
    expect(() => readPlatformEnv({ ...ENV, SOLOBRAND_EVENTS_URL: url })).toThrowError(msg);
  });
  it('allows http only to localhost (dev) and refuses a short signing key', () => {
    expect(readPlatformEnv({ ...ENV, SOLOBRAND_EVENTS_URL: 'http://localhost:8787/e' }).eventsUrl.host).toBe('localhost:8787');
    expect(() => readPlatformEnv({ ...ENV, SOLOBRAND_EVENTS_KEY: 'short' })).toThrowError(expect.objectContaining({ messageKey: 'platform.env_invalid' }));
  });
});

describe('signature', () => {
  it('round-trips and rejects tampering, wrong key, stale or malformed headers', async () => {
    const h = await signEvent(KEY, 1_800_000_000, '{"a":1}');
    expect(h).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(await verifyEventSignature(KEY, h, '{"a":1}', { now: 1_800_000_000 })).toBe(true);
    expect(await verifyEventSignature(KEY, h, '{"a":2}', { now: 1_800_000_000 })).toBe(false);
    expect(await verifyEventSignature('another-key-0123456789', h, '{"a":1}', { now: 1_800_000_000 })).toBe(false);
    expect(await verifyEventSignature(KEY, h, '{"a":1}', { now: 1_800_000_301 })).toBe(false);
    expect(await verifyEventSignature(KEY, null, '{"a":1}')).toBe(false);
    expect(await verifyEventSignature(KEY, 'garbage', '{"a":1}')).toBe(false);
    expect(parseSignatureHeader('t=abc,v1=00')).toBeNull();
    expect(parseSignatureHeader('t=1')).toBeNull();
    expect(parseSignatureHeader(`t=1,v0=x,v1=${'a'.repeat(64)}`)).toEqual({ timestamp: 1, signatures: ['a'.repeat(64)] });
  });
  it('matches a known HMAC-SHA256 vector (so SoloBrand can align)', async () => {
    // HMAC-SHA256("key", "1.body"), computed with Node's crypto (an independent implementation).
    expect(await signEvent('key', 1, 'body')).toBe('t=1,v1=91b5374b153842ad05b2c4eab9349b8321b14703165bd3fb8b034dfb8be98ae5');
  });
});

describe('ulid', () => {
  it('is 26 Crockford chars, time-sortable, unique', () => {
    const a = ulid(1000);
    const b = ulid(2000);
    expect(a).toMatch(ULID_PATTERN);
    expect(a < b).toBe(true);
    expect(new Set(Array.from({ length: 100 }, () => ulid())).size).toBe(100);
    expect(() => ulid(-1)).toThrow(RangeError);
  });
});

describe('events.emit', () => {
  it('posts a signed envelope inside waitUntil, verifiable by the receiver', async () => {
    const t = harness();
    await t.client.events.emit({ type: 'reserva.creada', contact: { email: 'ana@example.com', name: 'Ana' }, data: { seats: 2 } });
    expect(t.pending).toHaveLength(1);
    await t.flush();
    const [call] = t.calls;
    expect(call?.url).toBe(ENV.SOLOBRAND_EVENTS_URL);
    expect(call?.init.method).toBe('POST');
    expect(call?.init.redirect).toBe('manual');
    const body = JSON.parse(call!.body) as Record<string, unknown>;
    expect(body).toMatchObject({ type: 'reserva.creada', occurredAt: NOW.toISOString(), contact: { email: 'ana@example.com' }, data: { seats: 2 } });
    expect(body['id']).toMatch(ULID_PATTERN);
    expect(call!.headers.get('Idempotency-Key')).toBe(body['id']);
    expect(call!.headers.get('Authorization')).toBeNull();
    const sig = call!.headers.get(SIGNATURE_HEADER);
    expect(await verifyEventSignature(KEY, sig, call!.body, { now: Math.floor(NOW.getTime() / 1000) })).toBe(true);
    expect(t.lines).toEqual([]);
  });

  it('keeps a given id and occurredAt', async () => {
    const t = harness();
    await t.client.events.emit({ type: 'a.b', id: 'order-42', occurredAt: '2026-01-01T00:00:00Z', data: {} });
    await t.flush();
    expect(JSON.parse(t.calls[0]!.body)).toMatchObject({ id: 'order-42', occurredAt: '2026-01-01T00:00:00.000Z' });
  });

  it('retries 3 times with backoff on 5xx / network, same id and body every time', async () => {
    const t = harness([new Response('', { status: 503 }), new TypeError('network'), new Response('', { status: 500 }), new Response('', { status: 202 })]);
    await t.client.events.emit({ type: 'x.y', data: {} });
    await t.flush();
    expect(t.calls).toHaveLength(4);
    expect(t.sleeps).toEqual([250, 500, 1000]);
    const ids = t.calls.map((c) => c.headers.get('Idempotency-Key'));
    expect(new Set(ids).size).toBe(1);
    expect(new Set(t.calls.map((c) => c.body)).size).toBe(1);
    expect(t.lines.filter((l) => l.message === 'platform.event_retry')).toHaveLength(3);
    expect(t.lines.some((l) => l.message === 'platform.event_failed')).toBe(false);
  });

  it('gives up after 4 attempts, logs the type, never throws', async () => {
    const t = harness([0, 1, 2, 3].map(() => new Response('', { status: 502 })));
    await expect(t.client.events.emit({ type: 'x.y', data: {} })).resolves.toBeUndefined();
    await t.flush();
    expect(t.calls).toHaveLength(4);
    expect(t.lines.at(-1)).toMatchObject({ level: 'error', message: 'platform.event_failed', context: { type: 'x.y', attempts: 4, status: 502 } });
  });

  it('does not retry a 4xx (other than 429)', async () => {
    const t = harness([new Response('', { status: 400 })]);
    await t.client.events.emit({ type: 'x.y', data: {} });
    await t.flush();
    expect(t.calls).toHaveLength(1);
    expect(t.lines).toHaveLength(1);
    expect(t.lines[0]).toMatchObject({ message: 'platform.event_failed', context: { status: 400 } });
  });

  it('retries a 429', async () => {
    const t = harness([new Response('', { status: 429 }), new Response('', { status: 200 })]);
    await t.client.events.emit({ type: 'x.y', data: {} });
    await t.flush();
    expect(t.calls).toHaveLength(2);
  });

  it('never logs personal data or the signing key / token', async () => {
    const t = harness([0, 1, 2, 3].map(() => new TypeError('fetch failed to https://events… ana@example.com')));
    await t.client.events.emit({
      type: 'contact.created',
      contact: { email: 'ana@example.com', phone: '+525512345678', name: 'Ana Pérez' },
      data: { note: 'vive en Calle Falsa 123' },
    });
    await t.flush();
    const text = t.logText();
    for (const pii of ['ana@example.com', '+525512345678', 'Ana Pérez', 'Calle Falsa', KEY, ENV.SOLOBRAND_APP_TOKEN]) expect(text).not.toContain(pii);
    expect(text).toContain('contact.created');
    expect(text).toContain('TypeError');
  });

  it('T-PL-5: never forwards password/token/secret keys in data or contact', async () => {
    const t = harness();
    await t.client.events.emit({
      type: 'user.registered',
      data: { plan: 'pro', password: 'hunter2', nested: { api_token: 'x', apiKey: 'y', client_secret: 'z', ok: 1 }, list: [{ remember_token: 't', v: 1 }] },
    });
    await t.flush();
    const body = JSON.parse(t.calls[0]!.body) as { data: unknown };
    expect(body.data).toEqual({ plan: 'pro', nested: { ok: 1 }, list: [{ v: 1 }] });
    expect(t.calls[0]!.body).not.toMatch(/hunter2|"x"|"y"|"z"/);
  });

  it('refuses an invalid type or id without fetching or throwing', async () => {
    const t = harness();
    await t.client.events.emit({ type: '../evil', data: {} });
    await t.client.events.emit({ type: 'a.b', id: '', data: {} });
    await t.client.events.emit({ type: 'a.b', occurredAt: 'yesterday', data: {} });
    await t.flush();
    expect(t.calls).toHaveLength(0);
    expect(t.lines.map((l) => l.context?.['reason'])).toEqual(['type', 'id', 'occurredAt']);
  });

  it('logs unserializable data instead of throwing', async () => {
    const t = harness();
    const data: Record<string, unknown> = {};
    Object.defineProperty(data, 'boom', { enumerable: true, get: () => { throw new Error('x'); } });
    await t.client.events.emit({ type: 'a.b', data });
    expect(t.calls).toHaveLength(0);
    expect(t.lines[0]).toMatchObject({ message: 'platform.event_invalid', context: { reason: 'data' } });
  });
});

describe('events.enabled (optional events, P24-120)', () => {
  it('is on only for the types SoloBrand listed for this app', () => {
    const on = harness([], {}, { ...ENV, SOLOBRAND_EVENTS_TYPES: 'lead.created, user.registered' });
    expect(on.client.events.enabled('user.registered')).toBe(true);
    expect(on.client.events.enabled('lead.created')).toBe(true);

    const off = harness([], {}, { ...ENV, SOLOBRAND_EVENTS_TYPES: 'lead.created' });
    expect(off.client.events.enabled('user.registered')).toBe(false);
  });

  it('is off when SoloBrand listed nothing (an app not switched on, or an older link)', () => {
    expect(harness().client.events.enabled('user.registered')).toBe(false);
    expect(harness([], {}, { ...ENV, SOLOBRAND_EVENTS_TYPES: 7 }).client.events.enabled('user.registered')).toBe(false);
  });
});

describe('events.sale', () => {
  it('maps paid/refunded/failed to crm.sale.*', async () => {
    const t = harness();
    await t.client.events.sale.paid({ amount_minor: 1999, currency: 'mxn', sale_id: 's1', contact: { email: 'a@b.co' } });
    await t.client.events.sale.refunded({ amount_minor: 500, currency: 'USD', id: 'r1' });
    await t.client.events.sale.failed({ amount_minor: 0, currency: 'EUR', occurredAt: '2026-01-01T00:00:00Z' });
    await t.flush();
    const bodies = t.calls.map((c) => JSON.parse(c.body) as Record<string, unknown>);
    expect(bodies.map((b) => b['type'])).toEqual(['crm.sale.paid', 'crm.sale.refunded', 'crm.sale.failed']);
    expect(bodies[0]).toMatchObject({ data: { amount_minor: 1999, currency: 'MXN', sale_id: 's1' }, contact: { email: 'a@b.co' } });
    expect(bodies[1]).toMatchObject({ id: 'r1' });
  });
  it.each([
    [{ amount_minor: 1.5, currency: 'MXN' }, 'amount_minor'],
    [{ amount_minor: -1, currency: 'MXN' }, 'amount_minor'],
    [{ amount_minor: 1, currency: 'pesos' }, 'currency'],
  ])('refuses %j', async (sale, reason) => {
    const t = harness();
    await t.client.events.sale.paid(sale);
    expect(t.calls).toHaveLength(0);
    expect(t.lines[0]?.context?.['reason']).toBe(reason);
  });
  it('is on the PlatformClient contract (resolved from platformToken) and saleEvents() is an alias', async () => {
    const t = harness();
    const plain: PlatformClient = t.client;
    await plain.events.sale.paid({ amount_minor: 100, currency: 'usd' });
    await t.flush();
    expect(JSON.parse(t.calls[0]!.body)).toMatchObject({ type: 'crm.sale.paid', data: { amount_minor: 100, currency: 'USD' } });
    expect(saleEvents(t.client)).toBe(t.client.events.sale);
  });
;
});

describe('services.call', () => {
  it('POSTs to SERVICES_URL/{name} with the bearer token and returns the value', async () => {
    const t = harness([json({ ok: true, value: { text: 'hola' } })]);
    const r = await t.client.services.call<{ text: string }>('ai.complete', { prompt: 'hi' });
    expect(r).toEqual({ ok: true, value: { text: 'hola' } });
    const c = t.calls[0]!;
    expect(c.url).toBe('https://api.solobrand.test/v1/services/ai.complete');
    expect(c.headers.get('Authorization')).toBe(`Bearer ${ENV.SOLOBRAND_APP_TOKEN}`);
    expect(c.init.redirect).toBe('manual');
    expect(JSON.parse(c.body)).toEqual({ prompt: 'hi' });
  });
  it('accepts { ok:true, data } and a bare JSON body', async () => {
    const t = harness([json({ ok: true, data: 1 }), json([1, 2]), new Response(null, { status: 204 })]);
    expect(await t.client.services.call('a', {})).toEqual({ ok: true, value: 1 });
    expect(await t.client.services.call('a', {})).toEqual({ ok: true, value: [1, 2] });
    expect(await t.client.services.call('a', {})).toEqual({ ok: true, value: undefined });
  });

  it('T-PL-1: refuses service names with /, .., @, :, %2f, whitespace — no fetch', async () => {
    const t = harness();
    for (const name of ['../admin', 'a/b', '@evil.com', 'http://x', 'a%2fb', 'a b', '', 'A', '.a', 'a..b', 'x'.repeat(101)]) {
      const r = await t.client.services.call(name, {});
      expect(r).toMatchObject({ ok: false, error: { code: 'internal', messageKey: 'platform.service_invalid' } });
    }
    expect(t.calls).toHaveLength(0);
  });

  it('T-PL-2: never follows redirects; a 3xx is an error and the token goes nowhere else', async () => {
    const t = harness([new Response(null, { status: 302, headers: { Location: 'https://evil.test/' } })]);
    const r = await t.client.services.call('ai.complete', {});
    expect(r).toMatchObject({ ok: false, error: { code: 'unavailable', messageKey: 'platform.bad_response' } });
    expect(t.calls).toHaveLength(1);
    expect(new URL(t.calls[0]!.url).origin).toBe('https://api.solobrand.test');
    expect(t.logText()).not.toContain(ENV.SOLOBRAND_APP_TOKEN);
  });

  it('402 → unavailable / platform.no_credits', async () => {
    const t = harness([json({ ok: false, reason: 'whatever' }, 402)]);
    expect(await t.client.services.call('ai.complete', {})).toEqual({
      ok: false,
      error: { code: 'unavailable', status: 503, messageKey: 'platform.no_credits' },
    });
  });

  it.each([
    [{ ok: false, reason: 'no_credits' }, 200, 'unavailable', 'platform.no_credits'],
    [{ ok: false, reason: 'rate_limited' }, 200, 'rate_limited', 'platform.rate_limited'],
    [{ ok: false, reason: 'forbidden' }, 200, 'forbidden', 'platform.forbidden'],
    [{ ok: false, reason: 'not_found' }, 404, 'internal', 'platform.service_not_found'],
    [{ ok: false, reason: 'mystery <script>' }, 200, 'unavailable', 'platform.service_failed'],
    [{ ok: false, reason: 'mystery' }, 500, 'unavailable', 'platform.unavailable'],
    [{}, 401, 'internal', 'platform.unauthorized'],
    [{}, 403, 'forbidden', 'platform.forbidden'],
    [{}, 404, 'internal', 'platform.service_not_found'],
    [{}, 400, 'validation_failed', 'platform.invalid_input'],
    [{}, 429, 'rate_limited', 'platform.rate_limited'],
    [{}, 500, 'unavailable', 'platform.unavailable'],
    [{}, 503, 'unavailable', 'platform.unavailable'],
  ])('maps %j / HTTP %i → %s %s', async (body, status, code, key) => {
    const t = harness([json(body, status)]);
    const r = await t.client.services.call('svc', {});
    expect(r).toMatchObject({ ok: false, error: { code, messageKey: key } });
    expect(t.lines[0]).toMatchObject({ level: 'warn', message: 'platform.service_failed', context: { service: 'svc', status } });
  });

  it('keeps a service detail that is a code (P24-262), never free text', async () => {
    const t = harness([
      json({ ok: false, reason: 'unavailable', detail: 'no_social_accounts' }, 409),
      json({ ok: false, reason: 'forbidden', detail: 'direct_posting_off' }, 403),
      json({ ok: false, reason: 'forbidden', detail: 'Ana <ana@example.com> has no access' }, 403),
    ]);
    expect(await t.client.services.call('social.post', {})).toMatchObject({ ok: false, error: { code: 'unavailable', params: { detail: 'no_social_accounts' } } });
    expect(await t.client.services.call('social.post', {})).toMatchObject({ ok: false, error: { code: 'forbidden', params: { detail: 'direct_posting_off' } } });
    const r = await t.client.services.call('social.post', {});
    expect(r.ok || r.error.params).toBeUndefined();
  });

  it('passes validation errors through when well-formed', async () => {
    const t = harness([json({ ok: false, reason: 'invalid_input', errors: { to: ['validation.email'] } }, 422), json({ ok: false, reason: 'invalid_input', errors: { to: 5 } }, 422)]);
    expect(await t.client.services.call('mail.send', {})).toMatchObject({ ok: false, error: { code: 'validation_failed', status: 422, errors: { to: ['validation.email'] } } });
    const r = await t.client.services.call('mail.send', {});
    expect(r.ok || 'errors' in r.error).toBe(false);
  });

  it('T-PL-4: oversized or non-JSON responses become Result errors', async () => {
    const big = 'x'.repeat(2048);
    const t = harness(
      [
        new Response('<html>oops</html>', { status: 200 }),
        new Response(big, { status: 200, headers: { 'content-length': '2048' } }),
        () => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } }), { status: 200 }),
        new Response('not json', { status: 500 }),
      ],
      { maxResponseBytes: 1024 },
    );
    expect(await t.client.services.call('a', {})).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
    expect(await t.client.services.call('a', {})).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
    expect(await t.client.services.call('a', {})).toMatchObject({ ok: false, error: { messageKey: 'platform.bad_response' } });
    expect(await t.client.services.call('a', {})).toMatchObject({ ok: false, error: { messageKey: 'platform.unavailable' } });
  });

  it('a network error is unavailable, logged without the token', async () => {
    const t = harness([new TypeError(`boom Bearer ${ENV.SOLOBRAND_APP_TOKEN}`)]);
    expect(await t.client.services.call('a', {})).toMatchObject({ ok: false, error: { code: 'unavailable', messageKey: 'platform.unavailable' } });
    expect(t.logText()).not.toContain(ENV.SOLOBRAND_APP_TOKEN);
  });
});

describe('services: idempotency and wait (P24-76)', () => {
  it('sends the idempotency key in the input, and refuses a bad one without a fetch', async () => {
    const t = harness([json({ ok: true, value: { status: 'pending', operation_id: '42' } }, 202)]);
    const r = await t.client.services.call('ai.chat', { prompt: 'hola' }, { idempotencyKey: 'pedido-7' });
    expect(r).toEqual({ ok: true, value: { status: 'pending', operation_id: '42' } });
    expect(JSON.parse(t.calls[0]!.body)).toEqual({ prompt: 'hola', idempotency_key: 'pedido-7' });

    for (const bad of ['', 'con espacio', 'x'.repeat(192)]) {
      expect(await t.client.services.call('ai.chat', {}, { idempotencyKey: bad })).toMatchObject({ ok: false, error: { messageKey: 'platform.idempotency_invalid' } });
    }
    expect(t.calls).toHaveLength(1);
  });

  it('caller travels as X-SoloBrand-Caller (P24-113), never in the input; a bad one is refused without a fetch', async () => {
    const t = harness([json({ ok: true, value: {} }), json({ ok: true, value: {} })]);
    await t.client.services.call('ai.chat', { prompt: 'x' }, { caller: 'plugin:solobrand.ecommerce.ai-search' });
    expect(t.calls[0]!.headers.get('X-SoloBrand-Caller')).toBe('plugin:solobrand.ecommerce.ai-search');
    expect(JSON.parse(t.calls[0]!.body)).toEqual({ prompt: 'x' });
    await t.client.services.call('ai.chat', {});
    expect(t.calls[1]!.headers.get('X-SoloBrand-Caller')).toBeNull();
    for (const bad of ['', 'Plugin:X', 'a b', 'x'.repeat(141), 'plugin:é']) {
      expect(await t.client.services.call('ai.chat', {}, { caller: bad })).toMatchObject({ ok: false, error: { messageKey: 'platform.caller_invalid' } });
    }
    expect(t.calls).toHaveLength(2);
  });

  it('wait() polls operations.get until the operation succeeds', async () => {
    const t = harness([
      json({ ok: true, value: { status: 'pending', operation_id: '42' } }),
      json({ ok: true, value: { status: 'succeeded', operation_id: '42', text: 'listo' } }),
    ]);
    const r = await t.client.services.wait<{ text: string }>('42', { intervalMs: 500 });
    expect(r).toEqual({ ok: true, value: { status: 'succeeded', operation_id: '42', text: 'listo' } });
    expect(t.calls.map((c) => c.url)).toEqual([
      'https://api.solobrand.test/v1/services/operations.get',
      'https://api.solobrand.test/v1/services/operations.get',
    ]);
    expect(JSON.parse(t.calls[0]!.body)).toEqual({ operation_id: 42 });
    expect(t.sleeps).toEqual([500]);
  });

  it('wait() maps a failed operation to its error and gives up with platform.pending after timeoutMs', async () => {
    const t = harness([
      json({ ok: true, value: { status: 'failed', operation_id: '9', reason: 'no_credits' } }),
      json({ ok: true, value: { status: 'pending', operation_id: '10' } }),
    ]);
    expect(await t.client.services.wait('9')).toMatchObject({ ok: false, error: { messageKey: 'platform.no_credits' } });
    expect(await t.client.services.wait('10', { timeoutMs: 100 })).toMatchObject({ ok: false, error: { code: 'unavailable', messageKey: 'platform.pending', params: { operation_id: '10' } } });
    expect(t.sleeps).toEqual([]);
  });

  it('wait() keeps a failed operation\'s detail code (P24-262), and drops one that is not a code', async () => {
    const t = harness([
      json({ ok: true, value: { status: 'failed', operation_id: '11', reason: 'unavailable', detail: 'no_social_accounts' } }),
      json({ ok: true, value: { status: 'failed', operation_id: '12', reason: 'unavailable', detail: 'Not <a code>' } }),
    ]);
    expect(await t.client.services.wait('11')).toMatchObject({ ok: false, error: { params: { detail: 'no_social_accounts' } } });
    const r = await t.client.services.wait('12');
    expect(!r.ok && r.error.params?.['detail']).toBeFalsy();
  });

  it('wait() refuses an id that is not a positive integer, without a fetch', async () => {
    const t = harness();
    expect(await t.client.services.wait('../x')).toMatchObject({ ok: false, error: { messageKey: 'platform.invalid_input' } });
    expect(t.calls).toHaveLength(0);
  });
});

describe('mail', () => {
  it('sends through the mail.send service', async () => {
    const t = harness([json({ ok: true })]);
    expect(await t.client.mail.send({ to: 'a@b.co', subject: 'Hola', text: 't', html: '<p>t</p>' })).toEqual({ ok: true, value: undefined });
    expect(t.calls[0]!.url).toMatch(/\/mail\.send$/);
    expect(JSON.parse(t.calls[0]!.body)).toEqual({ to: 'a@b.co', subject: 'Hola', text: 't', html: '<p>t</p>' });
  });
  it("P26-22-F2: purpose 'access' goes to SoloBrand (counted apart); without it, nothing is added", async () => {
    const t = harness([json({ ok: true }), json({ ok: true })]);
    expect(await t.client.mail.send({ to: 'a@b.co', subject: 's', text: 't', purpose: 'access' })).toEqual({ ok: true, value: undefined });
    expect(JSON.parse(t.calls[0]!.body)).toEqual({ to: 'a@b.co', subject: 's', text: 't', purpose: 'access' });
    await t.client.mail.send({ to: 'a@b.co', subject: 's', text: 't' });
    expect(JSON.parse(t.calls[1]!.body)).not.toHaveProperty('purpose');
  });
  it('maps failures (no credits)', async () => {
    const t = harness([json({}, 402)]);
    expect(await t.client.mail.send({ to: 'a@b.co', subject: 's', text: 't' })).toMatchObject({ ok: false, error: { messageKey: 'platform.no_credits' } });
  });
  it.each([
    { to: 'nope', subject: 's', text: 't' },
    { to: 'a@b.co', subject: 's\r\nBcc: x@y.z', text: 't' },
    { to: 'a@b.co\nBcc: x@y.z', subject: 's', text: 't' },
    // AUD-10: one recipient only — a list would mail someone else too.
    { to: 'victim@x.com,attacker', subject: 's', text: 't' },
    { to: 'victim@x.com;attacker@y.com', subject: 's', text: 't' },
    { to: 'victim@x.com,attacker@y.com', subject: 's', text: 't' },
    // P26-22-F2: only 'access' is a purpose; anything else is refused, never passed along.
    { to: 'a@b.co', subject: 's', text: 't', purpose: 'marketing' },
    { to: 'a@b.co', subject: 's', text: 't', purpose: 'ACCESS' },
  ])('refuses %j without calling SoloBrand', async (m) => {
    const t = harness();
    expect(await t.client.mail.send(m)).toMatchObject({ ok: false, error: { code: 'validation_failed', messageKey: 'platform.mail_invalid' } });
    expect(t.calls).toHaveLength(0);
  });
  it('platformMailer implements the auth Mailer port', async () => {
    const t = harness([json({ ok: true })]);
    const mailer: Mailer = platformMailer(t.client);
    expect(await mailer.send({ to: 'a@b.co', subject: 's', text: 't' })).toEqual({ ok: true, value: undefined });
  });
});

describe('platformProvider', () => {
  it('binds platformToken, adds messages, fails the boot on missing env with strict', async () => {
    const bad = createApplication({ env: { SOLOBRAND_APP_TOKEN: 'x' } });
    bad.register(platformProvider({ strict: true }));
    await expect(bad.boot()).rejects.toMatchObject({ messageKey: 'platform.env_missing' });

    const pending: Promise<unknown>[] = [];
    const calls: string[] = [];
    const app = createApplication({ env: ENV });
    app.register(
      platformProvider({
        ctx: () => ({ waitUntil: (p: Promise<unknown>) => pending.push(p) }) as unknown as ExecutionContext,
        fetch: (async (u: RequestInfo | URL) => {
          calls.push(String(u));
          return new Response('{}');
        }) as typeof fetch,
      }),
    );
    await app.boot();
    const client = app.make(platformToken);
    expect(app.make(platformToken)).toBe(client);
    await client.events.emit({ type: 'a.b', data: {} });
    await Promise.all(pending);
    expect(calls).toEqual([ENV.SOLOBRAND_EVENTS_URL]);
    expect(app.i18n.withLocale('es').t('platform.no_credits')).toBe(platformMessages.es['platform.no_credits']);
  });
  it('works without a ctx (delivery detached)', async () => {
    const app = createApplication({ env: ENV });
    app.register(platformProvider({ fetch: (async () => new Response('', { status: 500 })) as typeof fetch, retries: 0 }));
    await app.boot();
    await expect(app.make(platformToken).events.emit({ type: 'a.b', data: {} })).resolves.toBeUndefined();
  });
});

describe('messages and helpers', () => {
  it('es and en have the same keys', () => {
    expect(Object.keys(platformMessages.es).sort()).toEqual(Object.keys(platformMessages.en).sort());
  });
  it('scrubData drops prototype keys and copies dates/bigints', () => {
    const input = JSON.parse('{"__proto__":{"x":1},"d":1}') as Record<string, unknown>;
    expect(scrubData({ ...input, when: new Date(0), n: 10n, f: () => 1, u: undefined })).toEqual({ d: 1, when: '1970-01-01T00:00:00.000Z', n: '10' });
  });
});

describe('defaults', () => {
  it('uses globalThis.fetch and a real sleep when none is given', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 })).mockResolvedValueOnce(new Response('', { status: 200 }));
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
    const client = createPlatformClient(ENV, ctx, { backoffMs: 1, logger: { debug() {}, info() {}, warn() {}, error() {} } });
    await client.events.emit({ type: 'a.b', data: {} });
    await Promise.all(pending);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('readEventsEnv / readServicesEnv', () => {
  it('each part asks only for its own two vars', async () => {
    const { readEventsEnv, readServicesEnv } = await import('./index.js');
    expect(readEventsEnv({ SOLOBRAND_EVENTS_URL: 'https://e.test/v1', SOLOBRAND_EVENTS_KEY: KEY }).eventsUrl.host).toBe('e.test');
    expect(() => readEventsEnv({ SOLOBRAND_SERVICES_URL: 'https://s.test', SOLOBRAND_APP_TOKEN: 't' })).toThrowError(/SOLOBRAND_EVENTS_URL, SOLOBRAND_EVENTS_KEY/);
    expect(readServicesEnv({ SOLOBRAND_SERVICES_URL: 'https://s.test/v1', SOLOBRAND_APP_TOKEN: 't' }).appToken).toBe('t');
    expect(() => readServicesEnv({ SOLOBRAND_EVENTS_URL: 'https://e.test', SOLOBRAND_EVENTS_KEY: KEY })).toThrowError(/SOLOBRAND_SERVICES_URL, SOLOBRAND_APP_TOKEN/);
    expect(() => readEventsEnv({ SOLOBRAND_EVENTS_URL: 'https://e.test', SOLOBRAND_EVENTS_KEY: 'short' })).toThrowError(expect.objectContaining({ messageKey: 'platform.env_invalid' }));
  });

  it('createPlatformClient works with only the events vars, and throws with nothing', async () => {
    const { createPlatformClient } = await import('./index.js');
    const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
    expect(() => createPlatformClient({ SOLOBRAND_EVENTS_URL: 'https://e.test/v1', SOLOBRAND_EVENTS_KEY: KEY }, ctx)).not.toThrow();
    expect(() => createPlatformClient({}, ctx)).toThrowError(expect.objectContaining({ messageKey: 'platform.env_missing' }));
    // A part that is set but wrong is refused at construction, even with the other part fine (T-PL-2).
    const EV = { SOLOBRAND_EVENTS_URL: 'https://e.test/v1', SOLOBRAND_EVENTS_KEY: KEY };
    expect(() => createPlatformClient({ ...EV, SOLOBRAND_SERVICES_URL: 'http://s.test', SOLOBRAND_APP_TOKEN: 't' }, ctx)).toThrowError(expect.objectContaining({ messageKey: 'platform.env_invalid' }));
    expect(() => createPlatformClient({ ...EV, SOLOBRAND_EVENTS_KEY: 'short', SOLOBRAND_SERVICES_URL: 'https://s.test', SOLOBRAND_APP_TOKEN: 't' }, ctx)).toThrowError(expect.objectContaining({ messageKey: 'platform.env_invalid' }));
  });
});
