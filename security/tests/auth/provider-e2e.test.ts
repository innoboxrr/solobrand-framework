/**
 * T-BR-3, T-AU-2, T-AC-5, T-BR-1 — the real authProvider behind the real kernel, attacked like
 * a browser and an API client would be.
 */
import { describe, expect, it } from 'vitest';
import { createApplication, fakeClock } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { createKernel, respond } from '@solobrand/http';
import { authMiddlewareMap, authProvider, authRoutes, authTokens, memoryMailer, resolveAuthConfig } from '../targets.js';
import { APP } from '../helpers/context.js';
import { authDb } from '../helpers/auth-db.js';

const PASSWORD = 'correct horse battery staple';
const exec = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;

function world() {
  const db = authDb();
  const mailer = memoryMailer();
  const config = { tokens: { scopes: ['posts:read', 'posts:write'] }, passwords: { iterations: 10_000 }, verification: { required: false } };
  const app = createApplication({ env: { APP_URL: APP }, clock: fakeClock('2026-11-28T10:00:00.000Z'), providers: [authProvider(config)] });
  app.instance(dbTokens.database, db);
  app.instance(authTokens.mailer, mailer);
  const resolved = resolveAuthConfig([config], { APP_URL: APP });
  const kernel = createKernel({
    app,
    routes: (r) => {
      authRoutes(r);
      r.post('/api/transfer', () => respond({ moved: true })).middleware('auth');
      r.get('/api/billing', () => respond({ card: '4242' })).middleware('auth', 'verified');
      r.get('/api/posts', () => respond({ ok: true })).middleware('auth', 'scope:posts:read');
      r.post('/api/posts', () => respond({ ok: true })).middleware('auth', 'scope:posts:write');
    },
    middleware: authMiddlewareMap(resolved),
    global: ['auth.cookies', 'auth.csrf'],
  });
  const jar = new Map<string, { cookie: string | null; csrf: string | null }>();
  const send = async (
    method: string,
    path: string,
    o: { body?: unknown; as?: string; bearer?: string; csrf?: boolean; origin?: string | null; headers?: Record<string, string> } = {},
  ) => {
    const j = o.as ? (jar.get(o.as) ?? { cookie: null, csrf: null }) : null;
    const h = new Headers(o.headers ?? {});
    if (o.origin !== null) h.set('Origin', o.origin ?? APP);
    if (o.body !== undefined) h.set('Content-Type', 'application/json');
    if (j?.cookie) h.set('Cookie', j.cookie);
    if (j?.csrf && o.csrf !== false) h.set('X-CSRF-Token', j.csrf);
    if (o.bearer) h.set('Authorization', `Bearer ${o.bearer}`);
    const res = await kernel.fetch(new Request(APP + path, { method, headers: h, ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) }), {}, exec);
    if (j && o.as) {
      const sc = res.headers.get('Set-Cookie');
      if (sc) j.cookie = /Max-Age=0/i.test(sc) ? null : (sc.split(';')[0] ?? null);
      const c = res.headers.get('X-CSRF-Token');
      if (c) j.csrf = c;
      jar.set(o.as, j);
    }
    return res;
  };
  const signIn = async (email: string, as: string) => {
    await send('POST', '/auth/register', { body: { email, password: PASSWORD } });
    const res = await send('POST', '/auth/login', { body: { email, password: PASSWORD }, as });
    expect(res.status).toBe(200);
  };
  return { db, mailer, send, signIn, jar };
}

describe('Bearer exemption cannot carry a cookie session (T-BR-3)', () => {
  it('Bearer junk + valid session cookie + no CSRF token → 401, never the cookie user', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const res = await w.send('POST', '/api/transfer', { as: 'ana', csrf: false, bearer: 'junk-not-a-token', origin: 'https://evil.example' });
    expect(res.status).toBe(401);
  });

  it('Bearer of a well-formed but unknown token + cookie → 401', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const res = await w.send('POST', '/api/transfer', { as: 'ana', csrf: false, bearer: `sb_1_${'A'.repeat(43)}` });
    expect(res.status).toBe(401);
  });

  it('the cookie alone without the CSRF token → 419', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    expect((await w.send('POST', '/api/transfer', { as: 'ana', csrf: false })).status).toBe(419);
    expect((await w.send('POST', '/api/transfer', { as: 'ana' })).status).toBe(200);
  });

  it('a cross-site POST with the right token (token leaked) is still refused', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    expect((await w.send('POST', '/api/transfer', { as: 'ana', origin: 'https://attacker.solobrand.app', headers: { 'Sec-Fetch-Site': 'same-site' } })).status).toBe(419);
  });
});

describe('verified (T-AC-6)', () => {
  it('an unverified user is 403 on a verified route; a token of that user is too', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const res = await w.send('GET', '/api/billing', { as: 'ana' });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('4242');
    const minted = (await (await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } })).json()) as { data: { token: string } };
    expect((await w.send('GET', '/api/billing', { bearer: minted.data.token })).status).toBe(403);
  });
});

describe('registration does not enumerate (T-AU-2)', () => {
  it('a taken and a free e-mail get the same status and body', async () => {
    const w = world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@x.test', password: PASSWORD } });
    const taken = await w.send('POST', '/auth/register', { body: { email: 'ANA@x.test', password: PASSWORD } });
    const free = await w.send('POST', '/auth/register', { body: { email: 'new@x.test', password: PASSWORD } });
    expect(taken.status).toBe(free.status);
    expect(await taken.text()).toBe(await free.text());
    expect(taken.headers.get('Set-Cookie')).toBe(free.headers.get('Set-Cookie'));
  });

  it('forgot-password answers the same for a known and an unknown address', async () => {
    const w = world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@x.test', password: PASSWORD } });
    const known = await w.send('POST', '/auth/forgot-password', { body: { email: 'ana@x.test' } });
    const unknown = await w.send('POST', '/auth/forgot-password', { body: { email: 'nobody@x.test' } });
    expect(known.status).toBe(unknown.status);
    expect(await known.text()).toBe(await unknown.text());
  });

  it('login: unknown e-mail and wrong password give the same answer', async () => {
    const w = world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@x.test', password: PASSWORD } });
    const a = await w.send('POST', '/auth/login', { body: { email: 'ana@x.test', password: 'wrong password here' } });
    const b = await w.send('POST', '/auth/login', { body: { email: 'nobody@x.test', password: 'wrong password here' } });
    expect(a.status).toBe(b.status);
    expect(await a.text()).toBe(await b.text());
  });
});

describe('API tokens through HTTP (T-AC-5, T-AU-10)', () => {
  async function mint(w: ReturnType<typeof world>, scopes: string[]) {
    const res = await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes } });
    return { res, body: (await res.json()) as { data: { id: number; token: string } } };
  }

  it('a token cannot mint tokens (no scope escalation by a read token)', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const { body } = await mint(w, ['posts:read']);
    const res = await w.send('POST', '/auth/tokens', { bearer: body.data.token, body: { name: 'x', scopes: ['posts:write'] } });
    expect([401, 403]).toContain(res.status);
  });

  it('minting needs the CSRF token (a cross-site form cannot mint one for the attacker)', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const res = await w.send('POST', '/auth/tokens', { as: 'ana', csrf: false, body: { name: 'cli', scopes: ['posts:read'] } });
    expect(res.status).toBe(419);
  });

  it('the plain token is sent with Cache-Control: no-store', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const { res } = await mint(w, ['posts:read']);
    expect(res.headers.get('Cache-Control')).toMatch(/no-store/);
  });

  it('read token: GET ok, POST 403', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    const { body } = await mint(w, ['posts:read']);
    expect((await w.send('GET', '/api/posts', { bearer: body.data.token })).status).toBe(200);
    expect((await w.send('POST', '/api/posts', { bearer: body.data.token })).status).toBe(403);
  });

  it('bob cannot revoke or list ana’s tokens (IDOR)', async () => {
    const w = world();
    await w.signIn('ana@x.test', 'ana');
    await w.signIn('bob@x.test', 'bob');
    const { body } = await mint(w, ['posts:read']);
    const del = await w.send('DELETE', `/auth/tokens/${body.data.id}`, { as: 'bob' });
    expect([403, 404]).toContain(del.status);
    expect((await w.send('GET', '/api/posts', { bearer: body.data.token })).status).toBe(200);
    const list = await w.send('GET', '/auth/tokens', { as: 'bob' });
    expect(await list.text()).not.toContain('cli');
  });
});
