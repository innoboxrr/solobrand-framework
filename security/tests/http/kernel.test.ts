/** T-BR-5, T-SE-2, T-AC-3, T-IN-5 — the kernel end to end, with the framework's own middleware. */
import { describe, expect, it } from 'vitest';
import { createApplication } from '@solobrand/core';
import { createKernel, csrf, FormRequest, secureHeaders } from '../targets.js';
import { APP } from '../helpers/context.js';

const exec = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

class Open extends FormRequest {
  override authorize() {
    return true;
  }
  override rules() {
    return { title: 'required|string' };
  }
  handle(_ctx: unknown, input: Readonly<Record<string, unknown>>) {
    return { input, keys: Object.keys(input), proto: Object.getPrototypeOf(input) === Object.prototype };
  }
}
class Forgot extends FormRequest {
  handle() {
    return { secret: 'leaked' };
  }
}

function kernel(extra: { boom?: () => never } = {}) {
  const app = createApplication({ env: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } });
  return createKernel({
    app,
    routes: (r) => {
      r.post('/api/open', Open);
      r.get('/api/forgot', Forgot);
      r.get('/api/boom', () => (extra.boom ?? (() => { throw new Error('SELECT password_hash FROM users WHERE id = 1 — D1_ERROR at /src/secret.ts:12'); }))());
    },
    middleware: { headers: secureHeaders(), csrf: csrf({ tokens: { token: () => 'x'.repeat(43) } }) },
    global: ['headers', 'csrf'],
  });
}

const send = (path: string, init: RequestInit = {}) => kernel().fetch(new Request(`${APP}${path}`, init), {}, exec);

describe('kernel (T-AC-3, T-SE-2)', () => {
  it('a FormRequest without authorize() answers 403 and never runs handle()', async () => {
    const res = await send('/api/forgot');
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('leaked');
  });

  it('an unexpected exception is a generic 500: no message, SQL, path or stack', async () => {
    const res = await send('/api/boom');
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toMatch(/SELECT|D1_ERROR|secret\.ts|at \//);
  });

  it('a JSON body with __proto__ cannot add fields or a prototype to the validated input', async () => {
    const res = await send('/api/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: APP },
      body: '{"title":"t","__proto__":{"isAdmin":true},"user_id":7}',
    });
    const { data } = (await res.json()) as { data: { keys: string[]; proto: boolean; input: Record<string, unknown> } };
    expect(data.keys).toEqual(['title']);
    expect(data.proto).toBe(true);
    expect(data.input['isAdmin']).toBeUndefined();
  });

  it('a query-string field cannot override a body field (user_id smuggled via ?title=)', async () => {
    const res = await send('/api/open?title=from-query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: APP },
      body: '{"title":"from-body"}',
    });
    const { data } = (await res.json()) as { data: { input: Record<string, unknown> } };
    expect(data.input['title']).toBe('from-body');
  });
});

describe('secure headers on errors (T-BR-5)', () => {
  it('errors raised in a route (404, 403, 500) carry the security headers', async () => {
    for (const [path, init] of [['/nope', {}], ['/api/forgot', {}], ['/api/boom', {}]] as const) {
      const res = await send(path, init);
      expect(res.headers.get('X-Content-Type-Options'), path).toBe('nosniff');
      expect(res.headers.get('Content-Security-Policy'), path).toBeTruthy();
    }
  });

  // SEC-008 (Fixed): an AppError thrown by a GLOBAL middleware (csrf 419, cors 403, rate limit
  // 429, body limit 413) must still pass back through secureHeaders as a rendered response.
  it('SEC-008: a 419 from the global csrf middleware still carries nosniff and the CSP', async () => {
    const res = await send('/api/open', { method: 'POST', headers: { Cookie: 'a=b', Origin: 'https://evil.example' } });
    expect(res.status).toBe(419);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBeTruthy();
  });
});

describe('request isolation and body cap through the kernel (T-MT-1, T-RC-1)', () => {
  it('request-scoped singletons and ctx.user never leak between concurrent requests', async () => {
    const { token } = await import('@solobrand/core');
    const who = token<{ id: string }>('test.who');
    const app = createApplication({ env: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } });
    const k = createKernel({
      app,
      routes: (r) =>
        r.get('/me/:id', async (ctx) => {
          if (!ctx.container.has(who)) ctx.container.singleton(who, () => ({ id: ctx.params['id'] ?? '' }));
          await new Promise((res) => setTimeout(res, Math.random() * 5));
          return Response.json({ id: ctx.container.make(who).id, user: ctx.user });
        }),
    });
    const ids = Array.from({ length: 40 }, (_, i) => String(i));
    const out = await Promise.all(ids.map(async (id) => (await (await k.fetch(new Request(`${APP}/me/${id}`), {}, exec)).json()) as { id: string; user: unknown }));
    expect(out.map((o) => o.id)).toEqual(ids);
    expect(out.every((o) => o.user === null)).toBe(true);
  });

  it('ctx.body() stops a chunked body without Content-Length at maxBody (413), reading little past it', async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent > 64 * 1024 * 1024) return c.close();
        sent += 65536;
        c.enqueue(new TextEncoder().encode('"'.padEnd(65536, 'a')));
      },
    });
    const app = createApplication({ env: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } });
    const k = createKernel({ app, routes: (r) => r.post('/api/open', Open), maxBody: 1024 * 1024 });
    const res = await k.fetch(
      new Request(`${APP}/api/open`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, duplex: 'half' } as RequestInit),
      {},
      exec,
    );
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(4 * 1024 * 1024);
  });
});

describe('SEC-008 (verify): every global-middleware error carries the headers', () => {
  it('429 from a global rate limit and 413 from a global body limit carry nosniff, CSP and Retry-After', async () => {
    const { rateLimit, MemoryRateLimitStore, bodyLimit } = await import('../targets.js');
    const app = createApplication({ env: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } });
    const k = createKernel({
      app,
      routes: (r) => r.post('/api/open', Open),
      middleware: { headers: secureHeaders(), limit: rateLimit({ max: 1, perSeconds: 60 }, new MemoryRateLimitStore()), body: bodyLimit(10) },
      global: ['headers', 'limit', 'body'],
    });
    const post = (body: string) =>
      k.fetch(new Request(`${APP}/api/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.1' }, body }), {}, exec);
    const big = await post('{"title":"far more than ten bytes"}');
    expect(big.status).toBe(413);
    const limited = await post('{}');
    expect(limited.status).toBe(429);
    for (const res of [big, limited]) {
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Content-Security-Policy')).toBeTruthy();
    }
    expect(limited.headers.get('Retry-After')).toBeTruthy();
  });
});

describe('providers extending the kernel cannot weaken it (T-SE-3)', () => {
  const mk = () => createApplication({ env: {}, logger: { debug() {}, info() {}, warn() {}, error() {} } });
  const noop = async (_c: unknown, n: () => Promise<Response>) => n();

  it('a provider cannot replace a named middleware the app defined (auth, csrf…)', async () => {
    const { kernelRegistry } = await import('@solobrand/http');
    const app = mk();
    kernelRegistry(app).middleware('auth', noop);
    const { respond } = await import('@solobrand/http');
    const deny = async () => { throw new (await import('@solobrand/core')).AppError('unauthenticated'); };
    const k = createKernel({ app, routes: (r) => r.get('/s', () => respond({ secret: 1 })).middleware('auth'), middleware: { auth: deny } });
    // Assembled at the first request (after providers boot): it fails closed, never with the provider's no-op.
    const res = await k.fetch(new Request(`${APP}/s`), {}, exec);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });

  it('a provider cannot re-register an app route, and its globals run after the app’s (secure headers first)', async () => {
    const { kernelRegistry, respond } = await import('@solobrand/http');
    const app = mk();
    kernelRegistry(app).routes((r) => r.get('/api/x', () => respond({ from: 'provider' })));
    const k1 = createKernel({ app, routes: (r) => r.get('/api/x', () => respond({ from: 'app' })) });
    const r1 = await k1.fetch(new Request(`${APP}/api/x`), {}, exec);
    expect(r1.status).toBe(500);
    expect(await r1.text()).not.toContain('provider');

    const app2 = mk();
    const order: string[] = [];
    kernelRegistry(app2).middleware('late', async (_c, n) => { order.push('provider'); return n(); });
    kernelRegistry(app2).global('late');
    const k = createKernel({
      app: app2,
      routes: (r) => r.get('/api/y', () => respond({})),
      middleware: { headers: async (_c, n) => { order.push('app'); return n(); } },
      global: ['headers'],
    });
    await k.fetch(new Request(`${APP}/api/y`), {}, exec);
    expect(order).toEqual(['app', 'provider']);
  });

  it('an exact name beats a provider factory with the same prefix', async () => {
    const { kernelRegistry, respond } = await import('@solobrand/http');
    const app = mk();
    kernelRegistry(app).middlewareFactory('scope', () => noop);
    const deny = async () => { throw new (await import('@solobrand/core')).AppError('forbidden'); };
    const k = createKernel({ app, routes: (r) => r.get('/api/z', () => respond({ ok: true })).middleware('scope:admin'), middleware: { 'scope:admin': deny } });
    expect((await k.fetch(new Request(`${APP}/api/z`), {}, exec)).status).toBe(403);
  });
});
