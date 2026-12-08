/** P24-139: the browser's errors, through the real kernel, into the app's logger (and Sentry). */
import { createApplication, type Application } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import { clientErrorsProvider, parseClientError, parseSentryDsn, sentryEnvelope, withoutQuery, type ClientErrorsOptions } from './client-errors.js';
import { createKernel } from './kernel.js';

function setup(env: Record<string, unknown> = {}, options: Omit<ClientErrorsOptions, 'fetch'> = {}) {
  const sent: { url: string; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, body: String(init.body) });
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;
  const app: Application = createApplication({ env, providers: [clientErrorsProvider({ ...options, fetch: fakeFetch })] });
  const logged: [string, Record<string, unknown> | undefined][] = [];
  const error = app.logger.error.bind(app.logger);
  app.logger.error = (msg: string, ctx?: Record<string, unknown>) => {
    logged.push([msg, ctx]);
    error(msg, ctx);
  };
  const waits: Promise<unknown>[] = [];
  const execution = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException: () => {} } as unknown as ExecutionContext;
  const k = createKernel({ app, routes: () => {} });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    k.fetch(new Request('https://shop.test/api/client-errors', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'https://shop.test', 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'Test/1.0', ...headers } }), env, execution);
  return { post, logged, sent, waits };
}

const REPORT = { kind: 'error', message: 'x is not a function', name: 'TypeError', stack: 'TypeError: x\n    at https://shop.test/assets/index.js?v=1:3:7', source: 'https://shop.test/assets/index.js', line: 3, column: 7, page: 'https://shop.test/reset-password?token=SECRET#frag', release: 'abc123' };

describe('POST /api/client-errors', () => {
  it('logs client.error, cut and cleaned: the page and stack lose their query (tokens never reach a log); 204', async () => {
    const t = setup();
    const res = await t.post(REPORT);
    expect(res.status).toBe(204);
    expect(t.logged).toHaveLength(1);
    const [msg, ctx] = t.logged[0] ?? [];
    expect(msg).toBe('client.error');
    expect(ctx).toMatchObject({ kind: 'error', message: 'x is not a function', name: 'TypeError', line: 3, column: 7, page: 'https://shop.test/reset-password', userAgent: 'Test/1.0', release: 'abc123' });
    expect(JSON.stringify(ctx)).not.toContain('SECRET');
    expect(String(ctx?.['stack'])).toContain('https://shop.test/assets/index.js:3:7');
    expect(t.sent).toEqual([]);
  });

  it('not a report, not JSON, too big: dropped, still 204', async () => {
    const t = setup();
    for (const body of [{}, { message: '' }, [1], 'not json', JSON.stringify({ message: 'x'.repeat(20_000) })]) expect((await t.post(body)).status).toBe(204);
    expect(t.logged).toHaveLength(0);
  });

  it('limits per address and in total, per isolate', async () => {
    const t = setup({}, { perAddressPerMinute: 2, totalPerMinute: 3 });
    for (let i = 0; i < 4; i++) await t.post({ message: `e${i}` });
    expect(t.logged).toHaveLength(2);
    await t.post({ message: 'other' }, { 'cf-connecting-ip': '198.51.100.1' });
    await t.post({ message: 'third' }, { 'cf-connecting-ip': '198.51.100.2' });
    expect(t.logged).toHaveLength(3);
  });

  it('with SENTRY_DSN, the report also goes to Sentry as an envelope, inside waitUntil', async () => {
    const t = setup({ SENTRY_DSN: 'https://pubkey@o1.ingest.sentry.io/42', APP_ENV: 'production' });
    await t.post(REPORT);
    await Promise.all(t.waits);
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]?.url).toBe('https://o1.ingest.sentry.io/api/42/envelope/?sentry_key=pubkey&sentry_version=7');
    const [header, item, event] = (t.sent[0]?.body ?? '').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(header).toMatchObject({ dsn: 'https://pubkey@o1.ingest.sentry.io/42' });
    expect(item).toEqual({ type: 'event' });
    expect(event).toMatchObject({ platform: 'javascript', level: 'error', environment: 'production', release: 'abc123', exception: { values: [{ type: 'TypeError', value: 'x is not a function' }] }, request: { url: 'https://shop.test/reset-password' }, tags: { source: 'browser', kind: 'error' } });
    expect(t.sent[0]?.body).not.toContain('SECRET');
  });
});

describe('the pieces', () => {
  it('parseSentryDsn: https only, with a key and a numeric project (a path prefix kept)', () => {
    expect(parseSentryDsn('https://k@sentry.example.com/sub/7')?.envelope).toBe('https://sentry.example.com/sub/api/7/envelope/?sentry_key=k&sentry_version=7');
    for (const bad of [undefined, '', 'nope', 'http://k@h/1', 'https://h/1', 'https://k@h/abc']) expect(parseSentryDsn(bad)).toBeNull();
  });
  it('withoutQuery and parseClientError', () => {
    expect(withoutQuery('https://a.test/x?t=1#y')).toBe('https://a.test/x');
    expect(withoutQuery('javascript:alert(1)')).toBeNull();
    expect(withoutQuery('/relative?t=1')).toBe('/relative');
    expect(parseClientError({ message: 'm', kind: 'weird', line: -1 }, null)).toMatchObject({ kind: 'manual', line: null, userAgent: null });
    expect(parseClientError({ message: 'see https://a.test/r?token=abc now' }, null)?.message).toBe('see https://a.test/r now');
  });
  it('sentryEnvelope without release or environment', () => {
    const report = parseClientError({ message: 'm' }, null);
    if (report === null) throw new Error('no report');
    const event = JSON.parse(sentryEnvelope(report, 'https://k@h/1', new Date(0), null).trim().split('\n')[2] ?? '{}') as Record<string, unknown>;
    expect(event).not.toHaveProperty('release');
    expect(event).not.toHaveProperty('environment');
  });
});
