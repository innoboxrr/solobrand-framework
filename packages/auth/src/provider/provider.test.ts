/**
 * End to end through the real pieces: core Application, http Kernel (router,
 * FormRequest, validation, error envelope), db Migrator over SQLite, and every
 * auth sub-front, wired only by `authProvider` + `authRoutes` + `authMiddlewareMap`.
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApplication, fakeClock, type Application } from '@solobrand/core';
import { dbTokens, type Database, type Primitive, type Row } from '@solobrand/db';
import { createKernel, encodeTestPrincipal, generateTestKey, respond, type Kernel, type Principal } from '@solobrand/http';
// The migrator is implemented but not yet exported from @solobrand/db's index (integrator's job).
import { createMigrator } from '../../../db/src/migrations/migrator.js';
import { can } from '../gate/index.js';
import { testHookAllowed } from './index.js';
import { createAuthProvider, DatabaseAccountService } from '../index.js';
import type { AccountService } from '../contracts.js';
import { authProvider, authTokens, authMiddlewareMap, authMiddlewareTable, authRoutes, authMigrations, memoryMailer, resolveAuthConfig, type MemoryMailer } from '../index.js';

const APP = 'https://app.example.com';
const PASSWORD = 'correct horse battery staple';

function sqlite(): Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  const bind = (params: readonly Primitive[]) => params.map((p) => (typeof p === 'boolean' ? Number(p) : p));
  return {
    raw,
    async select<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return raw.prepare(sql).all(...bind(params)) as unknown as T[];
    },
    async first<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return (raw.prepare(sql).get(...bind(params)) as T | undefined) ?? null;
    },
    async execute(sql: string, params: readonly Primitive[] = []) {
      const r = raw.prepare(sql).run(...bind(params));
      return { changes: Number(r.changes), lastRowId: r.lastInsertRowid === undefined ? null : Number(r.lastInsertRowid) };
    },
    async batch(statements) {
      raw.exec('BEGIN');
      try {
        for (const s of statements) raw.prepare(s.sql).run(...bind(s.params ?? []));
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
    table() {
      throw new Error('unused');
    },
  };
}

interface World {
  app: Application;
  kernel: Kernel;
  db: ReturnType<typeof sqlite>;
  mailer: MemoryMailer;
  deferred: Promise<unknown>[];
  /** Sends a request; `as` keeps a cookie jar + CSRF token per client name. */
  send(method: string, path: string, init?: { body?: unknown; as?: string; bearer?: string; csrf?: boolean; headers?: Record<string, string> }): Promise<Response>;
  json(res: Response): Promise<{ data: unknown; message?: string; errors?: Record<string, string[]>; meta?: unknown }>;
  settle(): Promise<void>;
}

async function world(options: { verificationRequired?: boolean; registration?: 'open' | 'invite' | 'closed'; fromAppConfig?: Record<string, unknown>; appUrl?: string; holdMail?: boolean } = {}): Promise<World> {
  const db = sqlite();
  await createMigrator(db, authMigrations).migrate();
  const mailer = memoryMailer();
  // holdMail: every send waits for settle() before it reaches the mailer, so «nothing was sent
  // before the response» does not depend on how fast the deferred work runs (it starts at once).
  let openGate: () => void = () => {};
  let gate = Promise.resolve();
  const closeGate = (): void => {
    gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
  };
  if (options.holdMail === true) closeGate();
  const bound =
    options.holdMail === true
      ? {
          send: async (m: Parameters<typeof mailer.send>[0]) => {
            await gate;
            return mailer.send(m);
          },
        }
      : mailer;
  const config = {
    tokens: { scopes: ['posts:read', 'posts:write'] },
    passwords: { iterations: 10_000 },
    verification: { required: options.verificationRequired ?? false },
    ...(options.registration ? { registration: options.registration } : {}),
  };
  const app = createApplication({
    env: { APP_URL: options.appUrl ?? APP },
    clock: fakeClock('2026-11-28T10:00:00.000Z'),
    providers: [authProvider(config)],
    ...(options.fromAppConfig ? { config: { auth: options.fromAppConfig } } : {}),
  });
  app.instance(dbTokens.database, db);
  app.instance(authTokens.mailer, bound);
  // The provider mounts /auth, its middleware, the auth:* / scope:* factories and the
  // globals through the KernelRegistry: the app only lists its own routes.
  const kernel = createKernel({
    app,
    routes: (r) => {
      r.get('/secret', () => respond({ ok: true })).middleware('auth', 'verified');
      r.get('/posts', () => respond({ ok: true })).middleware('auth', 'scope:posts:read');
      r.post('/publish', () => respond({ ok: true })).middleware('auth', 'can:posts.publish');
    },
    middleware: { 'can:posts.publish': can('posts.publish') },
  });
  const deferred: Promise<unknown>[] = [];
  const jars = new Map<string, { cookie: string | null; csrf: string | null }>();
  return {
    app,
    kernel,
    db,
    mailer,
    deferred,
    async send(method, path, init = {}) {
      const jar = init.as ? (jars.get(init.as) ?? { cookie: null, csrf: null }) : null;
      const headers = new Headers({ Origin: APP, 'Accept-Language': 'en', ...init.headers });
      if (init.body !== undefined) headers.set('Content-Type', 'application/json');
      if (jar?.cookie) headers.set('Cookie', jar.cookie);
      if (jar?.csrf && init.csrf !== false) headers.set('X-CSRF-Token', jar.csrf);
      if (init.bearer) headers.set('Authorization', `Bearer ${init.bearer}`);
      const request = new Request(APP + path, {
        method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      const execution = { waitUntil: (p: Promise<unknown>) => void deferred.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
      const res = await kernel.fetch(request, {}, execution);
      if (jar && init.as) {
        const setCookie = res.headers.get('Set-Cookie');
        if (setCookie) {
          const pair = setCookie.split(';')[0] ?? '';
          jar.cookie = /=$/.test(pair) || /Max-Age=0/i.test(setCookie) ? null : pair;
        }
        const csrf = res.headers.get('X-CSRF-Token');
        if (csrf) jar.csrf = csrf;
        jars.set(init.as, jar);
      }
      return res;
    },
    async json(res) {
      return (await res.json()) as { data: unknown; message?: string; errors?: Record<string, string[]> };
    },
    async settle() {
      openGate();
      await Promise.all(deferred.splice(0));
      if (options.holdMail === true) closeGate();
    },
  };
}

async function signUpAndIn(w: World, email: string, as: string): Promise<number> {
  expect((await w.send('POST', '/auth/register', { body: { email, password: PASSWORD } })).status).toBe(202);
  const res = await w.send('POST', '/auth/login', { body: { email, password: PASSWORD }, as });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { user: { id: number } } };
  return body.data.user.id;
}

const mailToken = (mailer: MemoryMailer, to: string): string => {
  const m = /token=([A-Za-z0-9_-]+)/.exec(mailer.last(to)?.text ?? '');
  if (!m?.[1]) throw new Error(`no token mailed to ${to}`);
  return m[1];
};

describe('authProvider through the kernel', () => {
  it('runs every auth migration through the real Migrator, users first', async () => {
    const db = sqlite();
    const applied = await createMigrator(db, authMigrations).migrate();
    expect(applied[0]).toBe('0001_01_01_000000_create_users_table');
    expect(applied).toHaveLength(7);
    expect(applied.at(-1)).toBe('2026_11_28_000003_add_auth_version_to_users_and_sessions');
    const tables = (await db.select<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")).map((r) => r.name);
    for (const t of ['users', 'sessions', 'api_tokens', 'email_verifications', 'password_resets', 'auth_attempts']) expect(tables).toContain(t);
  });

  it('binds every authTokens entry, the gate included (one per app, deny by default)', async () => {
    const w = await world();
    await w.app.boot();
    for (const key of Object.keys(authTokens) as (keyof typeof authTokens)[]) expect(() => w.app.make(authTokens[key])).not.toThrow();
    const gate = w.app.make(authTokens.gate);
    expect(w.app.make(authTokens.gate)).toBe(gate);
    const ana = { id: 1, email: 'a@x.test', emailVerifiedAt: null, via: 'session' as const, scopes: '*' as const };
    expect(await gate.allows(ana, 'posts.publish')).toBe(false);
    gate.define('posts.publish', (u) => u.id === 1);
    expect(await gate.allows(ana, 'posts.publish')).toBe(true);
    expect(await gate.allows(null, 'posts.publish')).toBe(false);
    gate.define('boom', () => {
      throw new Error('policy bug');
    });
    expect(await gate.allows(ana, 'boom')).toBe(false);
    expect(w.app.make(authTokens.mailer)).toBe(w.mailer);
    expect(w.app.make(authTokens.config).appUrl).toBe(APP);
  });

  it('register → login → me → logout, with a rotated cookie and CSRF header', async () => {
    const w = await world();
    const id = await signUpAndIn(w, 'ana@example.com', 'ana');
    const me = await w.send('GET', '/auth/me', { as: 'ana' });
    expect(me.status).toBe(200);
    expect(((await w.json(me)).data as { user: { id: number; email: string }; via: string }).user).toMatchObject({ id, email: 'ana@example.com' });
    expect(JSON.stringify(await w.db.select('SELECT * FROM users'))).toContain('pbkdf2_sha256$');

    expect((await w.send('POST', '/auth/logout', { as: 'ana' })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(401);
  });

  it('login sets a known-device cookie AFTER the session cookie; it is rotated on the next login', async () => {
    const w = await world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    const first = await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD } });
    const cookies = first.headers.getSetCookie();
    expect(cookies[0]).toMatch(/^__Host-sb_session=/);
    const device = cookies.find((c) => c.startsWith('__Host-sb_device='));
    expect(device).toMatch(/; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=7776000$/);
    const token = /^__Host-sb_device=([^;]+)/.exec(device ?? '')?.[1] ?? '';
    expect(JSON.stringify(await w.db.select('SELECT * FROM auth_attempts'))).not.toContain(token);

    // The owner's browser gets in while the account is locked for strangers.
    for (let n = 0; n < 11; n++)
      for (let i = 0; i < 5; i++)
        await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: `nope ${i}` }, headers: { 'CF-Connecting-IP': `2001:db8:${n.toString(16)}::1` } });
    expect((await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD }, headers: { 'CF-Connecting-IP': '192.0.2.7' } })).status).toBe(429);
    const owner = await w.send('POST', '/auth/login', {
      body: { email: 'ana@example.com', password: PASSWORD },
      headers: { 'CF-Connecting-IP': '192.0.2.8', Cookie: `__Host-sb_device=${token}` },
    });
    expect(owner.status).toBe(200);
    const rotated = owner.headers.getSetCookie().find((c) => c.startsWith('__Host-sb_device='));
    expect(rotated).toBeDefined();
    expect(rotated).not.toContain(token);
  });

  it('logout-all closes every session; an API token cannot call it nor the verification resend (AUD-28, P24-72)', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    await w.send('POST', '/auth/login', { as: 'laptop', body: { email: 'ana@example.com', password: PASSWORD } });
    expect((await w.send('POST', '/auth/logout-all', { as: 'ana' })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(401);
    expect((await w.send('GET', '/auth/me', { as: 'laptop' })).status).toBe(401);

    await w.send('POST', '/auth/login', { as: 'ana', body: { email: 'ana@example.com', password: PASSWORD } });
    const created = await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } });
    const { token } = (await w.json(created)).data as { token: string };
    // A leaked token must not be able to sign its owner out everywhere.
    expect((await w.send('POST', '/auth/logout-all', { bearer: token })).status).toBe(401);
    // Nor make the account mail itself: the verification resend is session-only too (P24-72).
    expect((await w.send('POST', '/auth/email/resend', { bearer: token })).status).toBe(401);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(200);
  });

  it('tokens: scopes must be a list of strings', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const res = await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read', 3] } });
    expect(res.status).toBe(422);
  });

  it('a POST with a live session cookie but no CSRF token is refused (419)', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    expect((await w.send('POST', '/auth/logout', { as: 'ana', csrf: false })).status).toBe(419);
    expect((await w.send('POST', '/auth/logout', { as: 'ana', headers: { Origin: 'https://evil.example' } })).status).toBe(419);
  });

  it('guest routes refuse a signed-in user', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    expect((await w.send('POST', '/auth/login', { as: 'ana', body: { email: 'ana@example.com', password: PASSWORD } })).status).toBe(403);
  });

  it('attack: enumeration — register and forgot-password answer byte-for-byte the same; forgot does its work after the response', async () => {
    const w = await world({ holdMail: true });
    const first = await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    const again = await w.send('POST', '/auth/register', { body: { email: 'ANA@example.com', password: 'another fine passphrase' } });
    expect(again.status).toBe(first.status);
    expect(await again.text()).toBe(await first.text());
    expect(w.db.raw.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });

    // Whatever register mailed (held until now) goes out and is set aside: only forgot counts below.
    await w.settle();
    w.mailer.sent.length = 0;
    const known = await w.send('POST', '/auth/forgot-password', { body: { email: 'ana@example.com' } });
    const unknown = await w.send('POST', '/auth/forgot-password', { body: { email: 'nobody@example.com' } });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(await known.text()).toBe(await unknown.text());
    expect(w.mailer.sent).toHaveLength(0); // nothing happened before the response
    await w.settle();
    expect(w.mailer.sent.map((m) => m.to)).toEqual(['ana@example.com']);
  });

  it('attack: brute force over HTTP ends in 429 with Retry-After, same for unknown e-mails', async () => {
    const w = await world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    for (let i = 0; i < 5; i++) {
      const r = await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: `guess ${i}` }, headers: { 'CF-Connecting-IP': '203.0.113.9' } });
      expect(r.status).toBe(422);
    }
    const locked = await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD }, headers: { 'CF-Connecting-IP': '203.0.113.9' } });
    expect(locked.status).toBe(429);
    expect(locked.headers.get('retry-after')).toBe('900');

    const wrong = await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: 'nope' } });
    const unknown = await w.send('POST', '/auth/login', { body: { email: 'nobody@example.com', password: 'nope' } });
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toBe(await unknown.text());
  });

  it('API tokens: created by a session, used as Bearer, never mint tokens, scopes enforced, revoked', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const created = await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:write'] } });
    expect(created.status).toBe(201);
    const { id, token } = (await w.json(created)).data as { id: number; token: string };
    expect(token.startsWith('sb_')).toBe(true);

    // P26-22-F2 (SB·6): a key only enters a route that asks for a scope (or `auth:token`); a plain
    // `auth` route — the panel, /auth/me — refuses it, whatever scopes it carries.
    expect((await w.send('GET', '/auth/me', { bearer: token })).status).toBe(403);
    expect((await w.send('GET', '/secret', { bearer: token })).status).toBe(403);
    expect((await w.send('POST', '/publish', { bearer: token })).status).toBe(403);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(200);
    expect((await w.send('POST', '/auth/tokens', { bearer: token, body: { name: 'x', scopes: ['posts:write'] } })).status).toBe(401);
    expect((await w.send('GET', '/posts', { bearer: token })).status).toBe(403);
    const reader = (await w.json(await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'reader', scopes: ['posts:read'] } }))).data as { token: string };
    expect((await w.send('GET', '/posts', { bearer: reader.token })).status).toBe(200);
    expect((await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'bad', scopes: ['admin'] } })).status).toBe(422);

    const list = await w.send('GET', '/auth/tokens', { as: 'ana' });
    expect(((await w.json(list)).data as unknown[]).length).toBe(2); // cli and reader
    expect((await w.send('DELETE', `/auth/tokens/${id}`, { as: 'ana' })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { bearer: token })).status).toBe(401);
    expect((await w.send('GET', '/posts', { bearer: token })).status).toBe(401);
    expect((await w.send('DELETE', `/auth/tokens/${id}`, { as: 'ana' })).status).toBe(404);
  });

  it('API tokens off (app.json api_tokens: false, P24-249): no /auth/tokens and no bearer token signs in', async () => {
    const w = await world({ fromAppConfig: { tokens: { enabled: false } } });
    await signUpAndIn(w, 'ana@example.com', 'ana');
    expect((await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } })).status).toBe(404);
    expect((await w.send('GET', '/auth/tokens', { as: 'ana' })).status).toBe(404);
    // A token already in the table (minted before the switch) is refused too.
    const me = ((await w.json(await w.send('GET', '/auth/me', { as: 'ana' }))).data as { user: { id: number } }).user;
    const issued = await w.app.make(authTokens.tokens).issue(me.id, 'old', ['posts:read']);
    if (!issued.ok) throw new Error('issue failed');
    expect((await w.send('GET', '/auth/me', { bearer: issued.value.plainText })).status).toBe(401);
    expect(() => resolveAuthConfig([{ tokens: { enabled: 'no' } }], { APP_URL: APP })).toThrow();
  });

  it("attack: another user's token id cannot be revoked (404, untouched)", async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const created = await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } });
    const { id, token } = (await w.json(created)).data as { id: number; token: string };
    await signUpAndIn(w, 'eve@example.com', 'eve');
    expect((await w.send('DELETE', `/auth/tokens/${id}`, { as: 'eve' })).status).toBe(404);
    expect((await w.send('GET', '/posts', { bearer: token })).status).toBe(200);
  });

  it('attack: a bearer request never authenticates by the cookie riding along (CSRF exemption)', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    // Bogus bearer + valid cookie, no CSRF token: CSRF lets bearer through, so the cookie must not count.
    expect((await w.send('POST', '/auth/logout-all', { as: 'ana', csrf: false, bearer: 'sb_1_forged' })).status).toBe(401);
    expect((await w.send('GET', '/auth/tokens', { as: 'ana', bearer: 'sb_1_forged' })).status).toBe(401);
  });

  it('attack: password reset over HTTP revokes sessions and API tokens; the link works once', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const created = await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } });
    const { token } = (await w.json(created)).data as { token: string };

    await w.send('POST', '/auth/forgot-password', { body: { email: 'ana@example.com' } });
    await w.settle();
    const reset = mailToken(w.mailer, 'ana@example.com');
    const body = { token: reset, password: 'brand new passphrase', password_confirmation: 'brand new passphrase' };
    expect((await w.send('POST', '/auth/password/reset', { body })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(401);
    expect((await w.send('GET', '/auth/me', { bearer: token })).status).toBe(401);
    expect((await w.send('POST', '/auth/password/reset', { body: { ...body, password: 'x attacker pass 1', password_confirmation: 'x attacker pass 1' } })).status).toBe(422);
    expect((await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: 'brand new passphrase' } })).status).toBe(200);
  });

  it('APP_URL never reached the deploy (localhost fallback): forgot-password fails clearly, mints and mails nothing', async () => {
    const w = await world({ appUrl: 'http://localhost:8787' });
    await signUpAndIn(w, 'ana@example.com', 'ana');
    await w.settle();
    w.mailer.sent.length = 0;
    const before = w.db.raw.prepare('SELECT COUNT(*) AS n FROM password_resets').get();
    const known = await w.send('POST', '/auth/forgot-password', { body: { email: 'ana@example.com' } });
    const unknown = await w.send('POST', '/auth/forgot-password', { body: { email: 'nobody@example.com' } });
    await w.settle();
    expect(known.status).toBe(503);
    // Configuration, not the address: both answer the same (no enumeration).
    expect(await known.text()).toBe(await unknown.text());
    expect(w.mailer.sent).toEqual([]);
    expect(w.db.raw.prepare('SELECT COUNT(*) AS n FROM password_resets').get()).toEqual(before);
  });

  it('a local APP_URL still mails reset links to a local request (sb dev)', async () => {
    const w = await world({ appUrl: 'http://localhost:8787' });
    await signUpAndIn(w, 'ana@example.com', 'ana');
    await w.settle();
    const accounts = w.app.make(authTokens.accounts);
    await accounts.requestPasswordReset('ana@example.com', 'http://localhost:8787/auth/forgot-password');
    expect(w.mailer.last('ana@example.com')?.text).toContain('http://localhost:8787/auth/reset-password?token=');
  });

  it('issuePasswordResetLink: the forgot-password link, returned not mailed; it works once and signs the owner out everywhere', async () => {
    const w = await world();
    const id = await signUpAndIn(w, 'ana@example.com', 'ana');
    await w.settle();
    w.mailer.sent.length = 0;
    const accounts = w.app.make(authTokens.accounts);
    const first = await accounts.issuePasswordResetLink!(id, { origin: APP + '/api/solobrand/owner-access' });
    const r = await accounts.issuePasswordResetLink!(id, { origin: APP + '/api/solobrand/owner-access' });
    if (!r.ok || !first.ok) throw new Error('expected a link');
    expect(r.value.link.startsWith(`${APP}/auth/reset-password?token=`)).toBe(true);
    expect(r.value.expires_at).toBe('2026-11-28T11:00:00.000Z');
    expect(w.mailer.sent).toEqual([]);
    const token = (l: string) => new URL(l).searchParams.get('token') as string;
    const body = (t: string) => ({ token: t, password: 'brand new passphrase', password_confirmation: 'brand new passphrase' });
    // The newer link spends the older one.
    expect((await w.send('POST', '/auth/password/reset', { body: body(token(first.value.link)) })).status).toBe(422);
    expect((await w.send('POST', '/auth/password/reset', { body: body(token(r.value.link)) })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(401);
    expect((await w.send('POST', '/auth/password/reset', { body: body(token(r.value.link)) })).status).toBe(422);
    expect((await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: 'brand new passphrase' } })).status).toBe(200);
  });

  it('issuePasswordResetLink refuses a localhost APP_URL seen from a deployed origin, and an unknown user', async () => {
    const w = await world({ appUrl: 'http://localhost:8787' });
    const id = await signUpAndIn(w, 'ana@example.com', 'ana');
    const accounts = w.app.make(authTokens.accounts);
    const broken = await accounts.issuePasswordResetLink!(id, { origin: 'https://my-app.example.com/api/solobrand/owner-access' });
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.error).toMatchObject({ code: 'unavailable', status: 503, messageKey: 'auth.app_url_missing' });
    expect(w.db.raw.prepare('SELECT COUNT(*) AS n FROM password_resets').get()).toEqual({ n: 0 });
    const missing = await accounts.issuePasswordResetLink!(9999);
    expect(!missing.ok && missing.error.code).toBe('not_found');
  });

  it("attack: a signed-in user cannot use another user's verification link; 'verified' gates until then", async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const anaLink = mailToken(w.mailer, 'ana@example.com');
    await signUpAndIn(w, 'eve@example.com', 'eve');
    expect((await w.send('GET', '/secret', { as: 'eve' })).status).toBe(403);

    expect((await w.send('POST', '/auth/email/verify', { as: 'eve', body: { token: anaLink } })).status).toBe(422);
    expect((await w.send('GET', '/secret', { as: 'ana' })).status).toBe(403);
    expect((await w.send('POST', '/auth/email/verify', { as: 'ana', body: { token: anaLink } })).status).toBe(200);
    // The session principal is re-read on the next request.
    expect((await w.send('GET', '/secret', { as: 'ana' })).status).toBe(200);
    // A guest (another device) cannot verify (SB·7.22): 401, and the link is not spent.
    const eveLink = mailToken(w.mailer, 'eve@example.com');
    expect((await w.send('POST', '/auth/email/verify', { body: { token: eveLink } })).status).toBe(401);
    expect((await w.send('POST', '/auth/email/verify', { as: 'eve', body: { token: eveLink } })).status).toBe(200);
    expect((await w.send('POST', '/auth/email/verify', { as: 'eve', body: { token: eveLink } })).status).toBe(422);
  });

  it("attack (SB·7.22): someone registers another person's e-mail; that person's click on the mailed link verifies nothing", async () => {
    const w = await world();
    // Mallory registers boss@example.com (open registration) and keeps her session.
    const id = await signUpAndIn(w, 'boss@example.com', 'mallory');
    const link = mailToken(w.mailer, 'boss@example.com');
    const verifiedAt = (): unknown => (w.db.raw.prepare('SELECT email_verified_at AS v FROM users WHERE id = ?').get(id) as { v: unknown }).v;

    // The real owner of the inbox opens it with no session, then signed in to their own other account.
    const guest = await w.send('POST', '/auth/email/verify', { body: { token: link } });
    expect(guest.status).toBe(401);
    expect(JSON.stringify(await guest.json())).not.toContain('token_invalid'); // says nothing about the link
    await signUpAndIn(w, 'other@example.com', 'boss');
    expect((await w.send('POST', '/auth/email/verify', { as: 'boss', body: { token: link } })).status).toBe(422);
    expect(verifiedAt()).toBeNull();
    // Nothing was spent: the account's own session can still use it (the legitimate case).
    expect((await w.send('POST', '/auth/email/verify', { as: 'mallory', body: { token: link } })).status).toBe(200);
    expect(verifiedAt()).not.toBeNull();
  });

  it('resend verification answers 202 and mails later', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    w.mailer.sent.length = 0;
    expect((await w.send('POST', '/auth/email/resend', { as: 'ana' })).status).toBe(202);
    await w.settle();
    expect(w.mailer.sent).toHaveLength(1);
  });

  it('change password: needs the current one, rotates this session, closes the others', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    await w.send('POST', '/auth/login', { as: 'laptop', body: { email: 'ana@example.com', password: PASSWORD } });
    const bad = await w.send('POST', '/auth/password', { as: 'ana', body: { current_password: 'nope', password: 'brand new passphrase', password_confirmation: 'brand new passphrase' } });
    expect(bad.status).toBe(422);
    const ok = await w.send('POST', '/auth/password', {
      as: 'ana',
      body: { current_password: PASSWORD, password: 'brand new passphrase', password_confirmation: 'brand new passphrase' },
    });
    expect(ok.status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'laptop' })).status).toBe(401);
  });

  it("the container's gate guards routes through can(): closed until a policy allows", async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    expect((await w.send('POST', '/publish', { as: 'ana' })).status).toBe(403);
    w.app.make(authTokens.gate).define('posts.publish', (u) => u.email === 'ana@example.com');
    expect((await w.send('POST', '/publish', { as: 'ana' })).status).toBe(200);
    expect((await w.send('POST', '/publish')).status).toBe(401);
  });

  it('GET /auth/csrf hands the token in the header; a guest gets 204 with no token (never a 401)', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const res = await w.send('GET', '/auth/csrf', { as: 'ana' });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-CSRF-Token')).toBe(((await w.json(res)).data as { csrfToken: string }).csrfToken);
    const guest = await w.send('GET', '/auth/csrf');
    expect(guest.status).toBe(204);
    expect(guest.headers.get('X-CSRF-Token')).toBeNull();
    expect(guest.headers.get('Cache-Control')).toBe('no-store');
  });

  it('GET /auth/session: a guest is 200 { user: null } (no 401 on public pages); signed in, the same as /me; a bad bearer is 401', async () => {
    const w = await world();
    const guest = await w.send('GET', '/auth/session');
    expect(guest.status).toBe(200);
    expect((await w.json(guest)).data).toEqual({ user: null, via: null, scopes: [] });
    // /auth/me keeps its 401 for a guest (apps and their tests rely on it).
    expect((await w.send('GET', '/auth/me')).status).toBe(401);
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const me = await w.json(await w.send('GET', '/auth/me', { as: 'ana' }));
    const session = await w.send('GET', '/auth/session', { as: 'ana' });
    expect(session.status).toBe(200);
    const body = (await w.json(session)).data as { user: { email: string } };
    expect(body).toEqual(me.data);
    expect(body.user.email).toBe('ana@example.com');
    expect((await w.send('GET', '/auth/session', { bearer: 'sb_1_forged' })).status).toBe(401);
    // Signed out: a guest again, never a 401.
    await w.send('POST', '/auth/logout', { as: 'ana' });
    const after = await w.send('GET', '/auth/session', { as: 'ana' });
    expect(after.status).toBe(200);
    expect(((await w.json(after)).data as { user: unknown }).user).toBeNull();
  });

  it('answers in Spanish with Accept-Language: es', async () => {
    const w = await world();
    const res = await w.send('POST', '/auth/forgot-password', { body: { email: 'a@b.co' }, headers: { 'Accept-Language': 'es' } });
    expect((await w.json(res)).message).toBe('Si existe una cuenta con ese correo, te enviamos un enlace para restablecer la contraseña.');
  });

  it('a weak password is refused at once, with the policy message', async () => {
    const w = await world();
    const res = await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: 'pass123' } });
    expect(res.status).toBe(422);
    expect((await w.json(res)).errors?.password?.[0]).toBe('The password must be at least 8 characters.');
  });

  it('verification.required: minting tokens needs a verified e-mail', async () => {
    const w = await world({ verificationRequired: true });
    await signUpAndIn(w, 'ana@example.com', 'ana');
    expect((await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } })).status).toBe(403);
  });
});

describe('app.json auth.registration (FRAMEWORK-ISSUES #2)', () => {
  const body = { email: 'ana@example.com', password: PASSWORD };
  const users = (w: World) => w.db.raw.prepare('SELECT COUNT(*) AS n FROM users').get();

  it.each(['closed', 'invite'] as const)('%s: POST /auth/register answers 403 and creates, hashes and mails nothing', async (mode) => {
    const w = await world({ registration: mode });
    const res = await w.send('POST', '/auth/register', { body });
    expect(res.status).toBe(403);
    expect(await w.json(res)).toMatchObject({ message: 'Sign-up for new accounts is closed.' });
    await w.settle();
    expect(users(w)).toEqual({ n: 0 });
    expect(w.mailer.sent).toHaveLength(0);
  });

  it('closed from the app config section (what config/auth.ts forwards from app.json)', async () => {
    const w = await world({ fromAppConfig: { registration: 'closed' } });
    expect((await w.send('POST', '/auth/register', { body })).status).toBe(403);
  });

  it('open (and absent) keeps registration working; accounts made in code and login are unaffected when closed', async () => {
    for (const registration of ['open', undefined] as const) {
      const w = await world(registration ? { registration } : {});
      expect((await w.send('POST', '/auth/register', { body })).status).toBe(202);
    }
    const closed = await world({ registration: 'closed' });
    await closed.app.boot();
    expect((await closed.app.make(authTokens.accounts).register(body)).ok).toBe(true);
    expect((await closed.send('POST', '/auth/login', { body })).status).toBe(200);
  });

  it('refuses an unknown mode at boot; absent means open', () => {
    expect(() => resolveAuthConfig([{ appUrl: 'https://a.example', registration: 'public' }])).toThrow(expect.objectContaining({ params: { path: 'registration' } }));
    expect(resolveAuthConfig([{ appUrl: 'https://a.example' }]).registration).toBe('open');
  });
});

describe('a custom AccountService (parts.accounts)', () => {
  /** Plain-object errors (not AppError), no device support, no verifyEmailFor. */
  function fakeAccounts(inner: () => DatabaseAccountService): AccountService {
    return {
      register: (i) => inner().register(i),
      attempt: async (email, password, ip) => {
        const r = await inner().attempt(email, password, ip);
        return r.ok ? r : { ok: false, error: { code: r.error.code, status: r.error.status, messageKey: r.error.messageKey, ...(r.error.errors ? { errors: r.error.errors } : {}), ...(r.error.params ? { params: r.error.params } : {}) } };
      },
      sendVerification: (id) => inner().sendVerification(id),
      verifyEmail: (t) => inner().verifyEmail(t),
      requestPasswordReset: (e) => inner().requestPasswordReset(e),
      resetPassword: (t, p) => inner().resetPassword(t, p),
      changePassword: (u, c, n) => inner().changePassword(u, c, n),
    };
  }

  it('login and verification still work, with no device cookie and plain-object errors rendered', async () => {
    const db = sqlite();
    await createMigrator(db, authMigrations).migrate();
    const mailer = memoryMailer();
    let real: DatabaseAccountService | null = null;
    const app = createApplication({
      env: { APP_URL: APP },
      providers: [
        createAuthProvider({ passwords: { iterations: 10_000 } }, {
          accounts: (config, c, a) => {
            real ??= new DatabaseAccountService({ db: c.make(dbTokens.database), hasher: c.make(authTokens.hasher), mailer: c.make(authTokens.mailer), config, clock: a.clock, i18n: a.i18n });
            return fakeAccounts(() => real as DatabaseAccountService);
          },
        }),
      ],
    });
    app.instance(dbTokens.database, db);
    app.instance(authTokens.mailer, mailer);
    const kernel = createKernel({ app, routes: () => undefined });
    const execution = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
    const send = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      kernel.fetch(new Request(APP + path, { method: 'POST', headers: { Origin: APP, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }), {}, execution);

    expect((await send('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(202);
    const bad = await send('/auth/login', { email: 'ana@example.com', password: 'nope' });
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { errors: { email: string[] } }).errors.email[0]).toBe('These credentials do not match our records.');
    const login = await send('/auth/login', { email: 'ana@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.headers.getSetCookie().some((c) => c.startsWith('__Host-sb_device='))).toBe(false);
    const session = login.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    const csrf = login.headers.get('X-CSRF-Token') ?? '';

    const link = /token=([A-Za-z0-9_-]+)/.exec(mailer.last('ana@example.com')?.text ?? '')?.[1] ?? '';
    // A service that cannot tell whose link it is never verifies from the route (SB·7.22): signed in,
    // refused like an unknown link; as a guest, 401. Neither spends it.
    expect((await send('/auth/email/verify', { token: link }, { Cookie: session, 'X-CSRF-Token': csrf })).status).toBe(422);
    expect((await send('/auth/email/verify', { token: link })).status).toBe(401);
    expect((await (real as unknown as DatabaseAccountService).verifyEmail(link)).ok).toBe(true);
  });
});

describe('KernelRegistry wiring', () => {
  async function boot(options: { kernel?: boolean } = {}, wire?: { routes?: (r: import('@solobrand/http').Router) => void; middleware?: Record<string, import('@solobrand/http').Middleware>; global?: string[] }) {
    const db = sqlite();
    await createMigrator(db, authMigrations).migrate();
    const config = { tokens: { scopes: ['posts:read'] }, passwords: { iterations: 10_000 } };
    const app = createApplication({ env: { APP_URL: APP }, providers: [authProvider(config, options)] });
    app.instance(dbTokens.database, db);
    app.instance(authTokens.mailer, memoryMailer());
    const kernel = createKernel({ app, routes: wire?.routes ?? (() => undefined), ...(wire?.middleware ? { middleware: wire.middleware } : {}), ...(wire?.global ? { global: wire.global } : {}) });
    const execution = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
    const post = (path: string, body: unknown) =>
      kernel.fetch(new Request(APP + path, { method: 'POST', headers: { Origin: APP, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), {}, execution);
    return { app, kernel, post, execution };
  }

  it('an app that still wires /auth and the old map by hand keeps working (no duplicate names or routes)', async () => {
    const config = resolveAuthConfig([{ tokens: { scopes: ['posts:read'] } }], { APP_URL: APP });
    expect(authMiddlewareMap(config)).toEqual({});
    const w = await boot({}, { routes: (r) => authRoutes(r), middleware: { ...authMiddlewareMap(config) }, global: ['auth.cookies', 'auth.csrf'] });
    expect((await w.post('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(202);
    const login = await w.post('/auth/login', { email: 'ana@example.com', password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.headers.get('Set-Cookie')).toContain('__Host-sb_session=');
    expect(login.headers.get('X-CSRF-Token')).toBeTruthy();
  });

  it('an app can mount /auth under another prefix; the provider then skips its own', async () => {
    const w = await boot({}, { routes: (r) => authRoutes(r, { prefix: '/api/auth' }) });
    expect((await w.post('/api/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(202);
    expect((await w.post('/auth/register', { email: 'bob@example.com', password: PASSWORD })).status).toBe(404);
  });

  it('an app that mounted POST /auth/password/reset itself (the pre-0.1.21 workaround) still boots, and keeps its own', async () => {
    const w = await boot({}, { routes: (r) => void r.post('/auth/password/reset', () => respond({ own: true })) });
    const res = await w.post('/auth/password/reset', { token: 'x', password: PASSWORD, password_confirmation: PASSWORD });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { own: boolean } }).data.own).toBe(true);
    expect((await w.post('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(202);
  });

  it('the reset API is not the reset page: POST /auth/reset-password is no route (that path is the SPA page)', async () => {
    const w = await boot();
    expect((await w.post('/auth/reset-password', { token: 'x', password: PASSWORD, password_confirmation: PASSWORD })).status).toBe(404);
    expect((await w.post('/auth/password/reset', { token: 'A'.repeat(43), password: PASSWORD, password_confirmation: PASSWORD })).status).toBe(422);
  });

  it('kernel: false contributes nothing; authMiddlewareTable wires it by hand', async () => {
    const bare = await boot({ kernel: false });
    expect((await bare.post('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(404);
    const config = resolveAuthConfig([{ tokens: { scopes: ['posts:read'] } }], { APP_URL: APP });
    const byHand = await boot({ kernel: false }, { routes: (r) => authRoutes(r), middleware: authMiddlewareTable(config), global: ['auth.cookies', 'auth.csrf'] });
    expect((await byHand.post('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(202);
    expect((await byHand.post('/auth/login', { email: 'ana@example.com', password: PASSWORD })).headers.get('Set-Cookie')).toContain('__Host-sb_session=');
  });

  it('auth:token accepts a bearer token only', async () => {
    const w = await boot({}, { routes: (r) => void r.get('/api/x', (ctx) => respond({ via: ctx.user?.via ?? null })).middleware('auth:token') });
    await w.post('/auth/register', { email: 'ana@example.com', password: PASSWORD });
    const tokens = w.app.make(authTokens.tokens);
    const issued = await tokens.issue(1, 'cli', ['posts:read']);
    if (!issued.ok) throw new Error('issue');
    const get = (headers: Record<string, string>) => w.kernel.fetch(new Request(`${APP}/api/x`, { headers }), {}, w.execution);
    expect((await get({})).status).toBe(401);
    const res = await get({ Authorization: `Bearer ${issued.value.plainText}` });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { via: string } }).data.via).toBe('token');
  });

  it('auth:<guard> exists only for session and token: anything else fails the kernel build', async () => {
    const w = await boot({}, { routes: (r) => void r.get('/x', () => respond(null)).middleware('auth:cookie') });
    const res = await w.post('/auth/login', { email: 'a@b.co', password: 'x' });
    expect(res.status).toBe(500);
  });
});

describe('actingAs() hook in the guards (SEC-013)', () => {
  async function app(env: Record<string, unknown>) {
    const db = sqlite();
    await createMigrator(db, authMigrations).migrate();
    const LOCAL = 'https://app.test'; // the hook is inert off a local origin (SEC-016)
    const a = createApplication({ env: { APP_URL: LOCAL, ...env }, providers: [authProvider({ passwords: { iterations: 10_000 } })] });
    a.instance(dbTokens.database, db);
    a.instance(authTokens.mailer, memoryMailer());
    const kernel = createKernel({ app: a, routes: () => undefined });
    const execution = { waitUntil() {}, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
    const me = (principal: Principal, key: string) =>
      kernel.fetch(
        new Request(`${LOCAL}/auth/me`, { headers: { 'X-SoloBrand-Test-Principal': encodeTestPrincipal(principal), 'X-SoloBrand-Test-Key': key } }),
        {},
        execution,
      );
    // The user the hook names must exist for /auth/me.
    db.raw.prepare("INSERT INTO users (email, password_hash, created_at, updated_at) VALUES ('ana@example.com', 'x', 'now', 'now')").run();
    return { me };
  }
  const ana = (via: 'session' | 'token'): Principal => ({ id: 1, email: 'ana@example.com', emailVerifiedAt: null, via, scopes: via === 'session' ? '*' : [] });

  it('with SOLOBRAND_TESTING=1 and a random key, both guards honour it (what createTestApp sets)', async () => {
    const key = generateTestKey();
    const w = await app({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key });
    const res = await w.me(ana('session'), key);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: { via: string } }).data.via).toBe('session');
    // The token guard honours it too: the key is recognised (not 401), and /auth/me, a plain `auth`
    // route, refuses a key (P26-22-F2): 403, not 401.
    const asKey = await w.me(ana('token'), key);
    expect(asKey.status).toBe(403);
    expect(((await asKey.json()) as { message: string }).message).toMatch(/scope|alcance/);
    const wrong = `${key.slice(0, -1)}${key.endsWith('0') ? '1' : '0'}`; // one character off, never the same key
    expect((await w.me(ana('session'), wrong)).status).toBe(401);
  });

  it.each([
    ['no flag', (k: string) => ({ SOLOBRAND_TEST_KEY: k })],
    ['flag "true"', (k: string) => ({ SOLOBRAND_TESTING: 'true', SOLOBRAND_TEST_KEY: k })],
    ['flag 1 as a number', (k: string) => ({ SOLOBRAND_TESTING: 1, SOLOBRAND_TEST_KEY: k })],
    ['no key', () => ({ SOLOBRAND_TESTING: '1' })],
  ] as const)('production-like env (%s): the forged principal is ignored by both guards', async (_what, env) => {
    const key = generateTestKey();
    const w = await app(env(key));
    for (const via of ['session', 'token'] as const) expect((await w.me(ana(via), key)).status).toBe(401);
  });

  it('a low-entropy key (32 x "a", which the http reader alone accepts) never reaches the guards', async () => {
    const weak = 'a'.repeat(32);
    const w = await app({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: weak });
    for (const via of ['session', 'token'] as const) expect((await w.me(ana(via), weak)).status).toBe(401);
  });

  it('testHookAllowed: exact flag, ≥ 32 random bytes as hex or base64url, no repetition', () => {
    const hex = generateTestKey();
    expect(testHookAllowed({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: hex })).toBe(true);
    expect(testHookAllowed({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/[+/=]/g, 'x') })).toBe(true);
    for (const key of ['a'.repeat(64), 'ab'.repeat(32), '0123456789abcdef'.repeat(2), hex.slice(0, 63), `${hex.slice(0, 60)} xyz`, 42])
      expect(testHookAllowed({ SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key })).toBe(false);
    expect(testHookAllowed({ SOLOBRAND_TESTING: 'yes', SOLOBRAND_TEST_KEY: hex })).toBe(false);
  });
});

describe('resolveAuthConfig', () => {
  it('merges section by section over the defaults and freezes', () => {
    const c = resolveAuthConfig([{ throttle: { maxAttempts: 3 } }], { APP_URL: 'https://x.example/path' });
    expect(c.throttle).toEqual({ maxAttempts: 3, decaySeconds: 900 });
    expect(c.passwords.iterations).toBe(100_000);
    // The owner's default (2026-12-08): 8 characters, any password; each app raises it in config/auth.ts.
    expect(c.passwords.minLength).toBe(8);
    expect(c.passwords.rejectCommon).toBe(false);
    expect(resolveAuthConfig([{ appUrl: 'https://a.example', passwords: { minLength: 12, rejectCommon: true } }]).passwords).toMatchObject({ minLength: 12, rejectCommon: true });
    expect(resolveAuthConfig([{ appUrl: 'https://a.example', passwords: { minLength: 8, rejectCommon: false } }]).passwords).toMatchObject({ minLength: 8, rejectCommon: false });
    expect(c.appUrl).toBe('https://x.example');
    expect(Object.isFrozen(c.tokens.scopes)).toBe(true);
  });

  it.each([
    [{ appUrl: 'http://evil.example' }, 'appUrl'],
    [{ appUrl: 'not a url' }, 'appUrl'],
    [{ throttle: { maxAttempts: 0 } }, 'throttle.maxAttempts'],
    [{ passwords: { minLength: 4 } }, 'passwords.minLength'],
    [{ passwords: { minLength: 7 } }, 'passwords.minLength'],
    [{ passwords: { rejectCommon: 'no' } }, 'passwords.rejectCommon'],
    [{ tokens: { scopes: ['ok', 'bad scope'] } }, 'tokens.scopes'],
    [{ session: { sameSite: 'None' } }, 'session.sameSite'],
    [{ typo: true }, 'typo'],
  ])('refuses %j at %s', (input, path) => {
    expect(() => resolveAuthConfig([{ appUrl: 'https://a.example' }, input])).toThrow(expect.objectContaining({ params: { path } }));
  });

  it('fails the boot with a bad config', async () => {
    const app = createApplication({ env: {}, providers: [authProvider({ appUrl: 'ftp://x' })] });
    await expect(app.boot()).rejects.toMatchObject({ params: { path: 'appUrl' } });
  });

  it('accepts http only for localhost', () => {
    expect(resolveAuthConfig([{ appUrl: 'http://localhost:8787' }]).appUrl).toBe('http://localhost:8787');
  });
});

describe('the app\'s password policy from config/auth.ts, over HTTP', () => {
  it('passwords.rejectCommon: false and minLength 8 let POST /auth/register take a common 8-character password', async () => {
    const w = await world({ fromAppConfig: { passwords: { minLength: 8, rejectCommon: false } } });
    expect((await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: 'password' } })).status).toBe(202);
    const short = await w.send('POST', '/auth/register', { body: { email: 'bob@example.com', password: 'passwor' } });
    expect(short.status).toBe(422);
    expect((await w.json(short)).errors?.password).toEqual(['The password must be at least 8 characters.']);
  });

  it('by default any password of 8 characters is taken (no common list)', async () => {
    const w = await world({ fromAppConfig: {} });
    expect((await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: 'password' } })).status).toBe(202);
    const short = await w.send('POST', '/auth/register', { body: { email: 'bob@example.com', password: 'passwor' } });
    expect(short.status).toBe(422);
    expect((await w.json(short)).errors?.password).toEqual(['The password must be at least 8 characters.']);
  });

  it('an app that raises it in config/auth.ts gets its own minLength and the common list', async () => {
    const w = await world({ fromAppConfig: { passwords: { minLength: 12, rejectCommon: true } } });
    const common = await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: 'password1234' } });
    expect(common.status).toBe(422);
    expect((await w.json(common)).errors?.password).toEqual(['That password is too common. Choose another one.']);
    const short = await w.send('POST', '/auth/register', { body: { email: 'bob@example.com', password: 'vivid-kettl' } });
    expect((await w.json(short)).errors?.password).toEqual(['The password must be at least 12 characters.']);
  });
});

// ── independent audit 2026-11-28 (AUD-23 … AUD-31), over HTTP ─────────

describe('audit 2026-11-28 over HTTP', () => {
  const from = (ip: string): Record<string, string> => ({ 'CF-Connecting-IP': ip });

  it('AUD-24: register is limited per address BEFORE any hashing; another address is unaffected', async () => {
    const w = await world();
    for (let i = 0; i < 20; i++) {
      expect((await w.send('POST', '/auth/register', { body: { email: `u${i}@example.com`, password: PASSWORD }, headers: from('203.0.113.70') })).status).toBe(202);
    }
    const derive = crypto.subtle.deriveBits.bind(crypto.subtle);
    let derivations = 0;
    crypto.subtle.deriveBits = ((...args: Parameters<typeof derive>) => (derivations++, derive(...args))) as typeof derive;
    try {
      const refused = await w.send('POST', '/auth/register', { body: { email: 'late@example.com', password: PASSWORD }, headers: from('203.0.113.70') });
      expect(refused.status).toBe(429);
      expect(refused.headers.get('retry-after')).toBe('900');
      expect(derivations).toBe(0);
    } finally {
      crypto.subtle.deriveBits = derive;
    }
    await w.settle();
    expect(w.db.raw.prepare("SELECT COUNT(*) AS n FROM users WHERE email = 'late@example.com'").get()).toEqual({ n: 0 });
    expect(w.mailer.sent.some((m) => m.to === 'late@example.com')).toBe(false);
    expect((await w.send('POST', '/auth/register', { body: { email: 'other@example.com', password: PASSWORD }, headers: from('198.51.100.70') })).status).toBe(202);
  });

  it('AUD-24: forgot-password, reset-password and the verification resend are limited per address too', async () => {
    const w = await world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    for (let i = 0; i < 20; i++) await w.send('POST', '/auth/forgot-password', { body: { email: `x${i}@example.com` }, headers: from('203.0.113.71') });
    await w.settle();
    w.mailer.sent.length = 0;
    expect((await w.send('POST', '/auth/forgot-password', { body: { email: 'ana@example.com' }, headers: from('203.0.113.71') })).status).toBe(429);
    await w.settle();
    expect(w.mailer.sent).toHaveLength(0);

    for (let i = 0; i < 20; i++) {
      await w.send('POST', '/auth/password/reset', { body: { token: 'A'.repeat(43), password: PASSWORD, password_confirmation: PASSWORD }, headers: from('203.0.113.72') });
    }
    expect((await w.send('POST', '/auth/password/reset', { body: { token: 'A'.repeat(43), password: PASSWORD, password_confirmation: PASSWORD }, headers: from('203.0.113.72') })).status).toBe(429);

    const login = await w.send('POST', '/auth/login', { as: 'ana', body: { email: 'ana@example.com', password: PASSWORD } });
    expect(login.status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await w.send('POST', '/auth/email/resend', { as: 'ana', headers: from('203.0.113.73') })).status).toBe(202);
    expect((await w.send('POST', '/auth/email/resend', { as: 'ana', headers: from('203.0.113.73') })).status).toBe(429);
  });

  it('AUD-30: register never waits for its mail, a new address and a taken one alike', async () => {
    const w = await world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    await w.settle();
    w.mailer.sent.length = 0;
    // A mail provider that does not answer until we say so: an answer that waited for it would never come.
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => (release = r));
    const send = w.mailer.send.bind(w.mailer);
    w.mailer.send = async (m) => (await held, send(m));
    const answered = (path: string, email: string) =>
      Promise.race([
        w.send('POST', path, { body: { email, password: PASSWORD } }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${email}: the answer waited for the mail`)), 5_000)),
      ]);
    const fresh = await answered('/auth/register', 'new@example.com');
    const taken = await answered('/auth/register', 'ana@example.com');
    expect(await taken.text()).toBe(await fresh.text());
    expect(w.mailer.sent).toHaveLength(0);
    release();
    await w.settle();
    expect(w.mailer.sent.map((m) => m.to).sort()).toEqual(['ana@example.com', 'new@example.com']);
  });

  it('AUD-23: the login route trusts the device for the password it verified', async () => {
    const w = await world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    const login = await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: PASSWORD } });
    const device = /__Host-sb_device=([^;]+)/.exec(login.headers.getSetCookie().join('\n'))?.[1] ?? '';
    expect(device).not.toBe('');
    const hash = (w.db.raw.prepare('SELECT password_hash FROM users').get() as { password_hash: string }).password_hash;
    const { Throttle } = await import('../throttle/index.js');
    expect(w.db.raw.prepare('SELECT 1 AS x FROM auth_attempts WHERE key = ?').get(await Throttle.key('device', 'ana@example.com', hash, device))).toEqual({ x: 1 });
  });

  it('AUD-29: pruneAuth(app) — what the Worker cron calls — empties what nobody can use any more', async () => {
    const w = await world();
    await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    expect((await w.send('POST', '/auth/login', { as: 'ana', body: { email: 'ana@example.com', password: PASSWORD } })).status).toBe(200);
    await w.settle();
    w.db.raw.prepare("INSERT INTO sessions (id_hash, user_id, csrf_hash, last_seen_at, expires_at, created_at) VALUES ('old', 1, 'x', '2026-01-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z', 'x')").run();
    w.db.raw.prepare("INSERT INTO auth_attempts (key, attempts, reset_at) VALUES ('ended', 9, '2026-01-01T00:00:00.000Z')").run();
    const { pruneAuth } = await import('../index.js');
    const result = await pruneAuth(w.app);
    expect(result.sessions).toBe(1);
    expect(result.attempts).toBeGreaterThanOrEqual(1);
    expect(w.db.raw.prepare("SELECT COUNT(*) AS n FROM sessions WHERE id_hash = 'old'").get()).toEqual({ n: 0 });
    expect(w.db.raw.prepare("SELECT COUNT(*) AS n FROM auth_attempts WHERE key = 'ended'").get()).toEqual({ n: 0 });
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(200); // the live session survives
  });

  it('AUD-31: a session cookie without the __Host- prefix is refused at boot', () => {
    for (const cookie of ['sb_session', '__Secure-sb_session', '__host-sb_session', '__Host-', '__Host-a b']) {
      expect(() => resolveAuthConfig([{ session: { cookie } }], { APP_URL: APP })).toThrow(expect.objectContaining({ messageKey: 'auth.config_invalid', params: { path: 'session.cookie' } }));
    }
    expect(resolveAuthConfig([{ session: { cookie: '__Host-app_session' } }], { APP_URL: APP }).session.cookie).toBe('__Host-app_session');
  });
});
