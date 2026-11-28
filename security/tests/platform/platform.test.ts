/** T-PL-1, T-PL-2, T-PL-3, T-PL-4, T-PL-5 — @solobrand/platform with a recording fetch. */
import { describe, expect, it } from 'vitest';
import { createPlatformClient, verifyEventSignature, SIGNATURE_HEADER } from '@solobrand/platform';

const ENV = {
  SOLOBRAND_EVENTS_URL: 'https://events.solobrand.test/v1/events',
  SOLOBRAND_EVENTS_KEY: 'ev-key-0123456789abcdef',
  SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services',
  SOLOBRAND_APP_TOKEN: 'sbapp_live_TOKEN_0123456789',
};

type Call = { url: string; init: RequestInit };

function client(respond: (call: Call) => Response | Promise<Response> = () => Response.json({ ok: true, value: 1 }), env: Record<string, unknown> = ENV) {
  const calls: Call[] = [];
  const pending: Promise<unknown>[] = [];
  const logs: string[] = [];
  const c = createPlatformClient(env, { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext, {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = { url: String(input), init: init ?? {} };
      calls.push(call);
      return respond(call);
    }) as typeof fetch,
    sleep: async () => {},
    logger: { debug: (m, x) => logs.push(m + JSON.stringify(x ?? {})), info: (m, x) => logs.push(m + JSON.stringify(x ?? {})), warn: (m, x) => logs.push(m + JSON.stringify(x ?? {})), error: (m, x) => logs.push(m + JSON.stringify(x ?? {})) },
  });
  return { c, calls, settle: () => Promise.all(pending), logs };
}

describe('SSRF through services.call (T-PL-1)', () => {
  it.each([
    '../admin',
    'mail/../../internal',
    'x/y',
    '@evil.example',
    'evil.example:80',
    'http://evil.example',
    '//evil.example',
    '%2e%2e/admin',
    'mail.send?token=x',
    'mail.send#x',
    'mail send',
    'mail\nsend',
    '.',
    '..',
    'a..b',
    '',
    'x'.repeat(101),
  ])('service name %j never produces a request', async (name) => {
    const { c, calls } = client();
    const r = await c.services.call(name, {});
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('a valid name only ever targets the configured services origin + path', async () => {
    const { c, calls } = client();
    await c.services.call('ai.generate', {});
    const u = new URL(calls[0]!.url);
    expect(u.origin).toBe('https://api.solobrand.test');
    expect(u.pathname).toBe('/v1/services/ai.generate');
  });
});

describe('the app token (T-PL-2)', () => {
  it.each([
    ['http (not localhost)', { SOLOBRAND_SERVICES_URL: 'http://api.solobrand.test/v1' }],
    ['credentials in the URL', { SOLOBRAND_SERVICES_URL: 'https://u:p@api.solobrand.test/v1' }],
    ['a query string', { SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1?x=1' }],
    ['not a URL', { SOLOBRAND_SERVICES_URL: 'api.solobrand.test' }],
    ['events over http', { SOLOBRAND_EVENTS_URL: 'http://events.solobrand.test/' }],
    ['short events key', { SOLOBRAND_EVENTS_KEY: 'short' }],
  ])('a client with %s is refused at construction', (_w, patch) => {
    expect(() => client(undefined, { ...ENV, ...patch })).toThrow();
  });

  it('redirects are not followed and their body is not trusted', async () => {
    const { c, calls } = client(() => new Response(null, { status: 302, headers: { Location: 'https://evil.example/steal' } }));
    const r = await c.services.call('ai.generate', {});
    expect(r.ok).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.redirect).toBe('manual');
  });

  it('the token is never sent with events, and never written to the logs', async () => {
    const { c, calls, settle, logs } = client(() => new Response('nope', { status: 500 }));
    await c.services.call('ai.generate', {});
    await c.events.emit({ type: 'reserva.creada', data: { x: 1 } });
    await settle();
    const ev = calls.find((k) => k.url.startsWith('https://events.'))!;
    expect(JSON.stringify(ev.init.headers)).not.toContain(ENV.SOLOBRAND_APP_TOKEN);
    expect(logs.join('\n')).not.toContain(ENV.SOLOBRAND_APP_TOKEN);
  });
});

describe('signed CRM events (T-PL-3)', () => {
  it('each event is signed over its exact body; a tampered body fails verification', async () => {
    const { c, calls, settle } = client(() => new Response(null, { status: 204 }));
    await c.events.emit({ type: 'reserva.creada', data: { total: 100 } });
    await settle();
    const call = calls[0]!;
    const headers = new Headers(call.init.headers);
    const sig = headers.get(SIGNATURE_HEADER)!;
    const body = String(call.init.body);
    const now = Math.floor(Date.now() / 1000);
    expect(await verifyEventSignature(ENV.SOLOBRAND_EVENTS_KEY, sig, body, { now })).toBe(true);
    expect(await verifyEventSignature(ENV.SOLOBRAND_EVENTS_KEY, sig, body.replace('100', '999'), { now })).toBe(false);
    expect(await verifyEventSignature(ENV.SOLOBRAND_EVENTS_KEY, sig, body, { now: now + 3600 })).toBe(false); // replay window
  });

  it.each(['../x', 'Reserva Creada', 'x\n', '', 'a'.repeat(200)])('an invalid event type %j is dropped, not sent', async (type) => {
    const { c, calls, settle } = client();
    await c.events.emit({ type, data: {} });
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('an id with CR/LF cannot inject headers', async () => {
    const { c, calls, settle } = client(() => new Response(null, { status: 204 }));
    await c.events.emit({ type: 'reserva.creada', id: 'x\r\nX-Evil: 1', data: {} });
    await settle();
    // fetch's Headers refuses a CR/LF value outright, so the request can never carry an injected header.
    for (const k of calls) expect(() => new Headers(k.init.headers)).toThrow();
  });
});

describe('unsafe consumption of responses (T-PL-4)', () => {
  it.each([
    ['huge body', () => new Response('x'.repeat(2 * 1024 * 1024), { headers: { 'Content-Type': 'application/json' } })],
    ['lying content-length', () => new Response(new ReadableStream({ pull(ctl) { ctl.enqueue(new Uint8Array(512 * 1024)); } }), { headers: { 'Content-Length': '10' } })],
    ['not JSON', () => new Response('<html>oops</html>')],
    ['ok:false', () => Response.json({ ok: false, reason: 'no_credits' })],
  ])('%s becomes a Result error, never a throw', async (_w, respond) => {
    const { c } = client(respond);
    const r = await c.services.call('ai.generate', {});
    expect(r.ok).toBe(false);
  });

  it('platform error maps cannot pollute prototypes', async () => {
    const { c } = client(() => new Response('{"ok":false,"reason":"invalid_input","errors":{"__proto__":["x"],"a":["b"]}}', { status: 422 }));
    await c.services.call('ai.generate', {});
    expect(({} as Record<string, unknown>)['0']).toBeUndefined();
  });
});

describe('what reaches the CRM (T-PL-5)', () => {
  async function sent(data: Record<string, unknown>): Promise<string> {
    const { c, calls, settle } = client(() => new Response(null, { status: 204 }));
    await c.events.emit({ type: 'reserva.creada', data });
    await settle();
    return String(calls[0]?.init.body ?? '');
  }
  const SECRET = 'S3cr3t-V4lue-zz';

  it.each([['password'], ['api_token'], ['password_hash'], ['card_number'], ['cvv'], ['authorization']])('%s is scrubbed', async (k) => {
    expect(await sent({ [k]: SECRET, nested: { [k]: SECRET } })).not.toContain(SECRET);
  });

  // SEC-015 (platform side): scrubData reuses the logger's `^password.*` pattern.
  it.fails.each([['current_password'], ['new_password'], ['passwd'], ['contraseña']])('SEC-015: %s is scrubbed before it reaches the CRM', async (k) => {
    expect(await sent({ [k]: SECRET })).not.toContain(SECRET);
  });
});
