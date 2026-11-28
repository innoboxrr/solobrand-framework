/**
 * End to end through the real pieces: core Application, http Kernel (router,
 * FormRequest, validation, error envelope), db Migrator over SQLite, and every
 * auth sub-front, wired only by `authProvider` + `authRoutes` + `authMiddlewareMap`.
 */
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createApplication, fakeClock, type Application } from '@solobrand/core';
import { dbTokens, type Database, type Primitive, type Row } from '@solobrand/db';
import { createKernel, respond, type Kernel } from '@solobrand/http';
// The migrator is implemented but not yet exported from @solobrand/db's index (integrator's job).
import { createMigrator } from '../../../db/src/migrations/migrator.js';
import { can } from '../gate/index.js';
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

async function world(options: { verificationRequired?: boolean } = {}): Promise<World> {
  const db = sqlite();
  await createMigrator(db, authMigrations).migrate();
  const mailer = memoryMailer();
  const config = {
    tokens: { scopes: ['posts:read', 'posts:write'] },
    passwords: { iterations: 10_000 },
    verification: { required: options.verificationRequired ?? false },
  };
  const app = createApplication({ env: { APP_URL: APP }, clock: fakeClock('2026-11-28T10:00:00.000Z'), providers: [authProvider(config)] });
  app.instance(dbTokens.database, db);
  app.instance(authTokens.mailer, mailer);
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
      await Promise.all(deferred.splice(0));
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
    expect(applied).toHaveLength(6);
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
    const w = await world();
    const first = await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: PASSWORD } });
    const again = await w.send('POST', '/auth/register', { body: { email: 'ANA@example.com', password: 'another fine passphrase' } });
    expect(again.status).toBe(first.status);
    expect(await again.text()).toBe(await first.text());
    expect(w.db.raw.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });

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

    const me = await w.send('GET', '/auth/me', { bearer: token });
    expect(((await w.json(me)).data as { via: string }).via).toBe('token');
    expect((await w.send('POST', '/auth/tokens', { bearer: token, body: { name: 'x', scopes: ['posts:write'] } })).status).toBe(401);
    expect((await w.send('GET', '/posts', { bearer: token })).status).toBe(403);
    expect((await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'bad', scopes: ['admin'] } })).status).toBe(422);

    const list = await w.send('GET', '/auth/tokens', { as: 'ana' });
    expect(((await w.json(list)).data as unknown[]).length).toBe(1);
    expect((await w.send('DELETE', `/auth/tokens/${id}`, { as: 'ana' })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { bearer: token })).status).toBe(401);
    expect((await w.send('DELETE', `/auth/tokens/${id}`, { as: 'ana' })).status).toBe(404);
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
    expect((await w.send('POST', '/auth/reset-password', { body })).status).toBe(200);
    expect((await w.send('GET', '/auth/me', { as: 'ana' })).status).toBe(401);
    expect((await w.send('GET', '/auth/me', { bearer: token })).status).toBe(401);
    expect((await w.send('POST', '/auth/reset-password', { body: { ...body, password: 'x attacker pass 1', password_confirmation: 'x attacker pass 1' } })).status).toBe(422);
    expect((await w.send('POST', '/auth/login', { body: { email: 'ana@example.com', password: 'brand new passphrase' } })).status).toBe(200);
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
    // A guest (another device) may use a link too, once.
    const eveLink = mailToken(w.mailer, 'eve@example.com');
    expect((await w.send('POST', '/auth/email/verify', { body: { token: eveLink } })).status).toBe(200);
    expect((await w.send('POST', '/auth/email/verify', { body: { token: eveLink } })).status).toBe(422);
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

  it('GET /auth/csrf hands the token in the header; 401 for guests', async () => {
    const w = await world();
    await signUpAndIn(w, 'ana@example.com', 'ana');
    const res = await w.send('GET', '/auth/csrf', { as: 'ana' });
    expect(res.status).toBe(200);
    expect(res.headers.get('X-CSRF-Token')).toBe(((await w.json(res)).data as { csrfToken: string }).csrfToken);
    expect((await w.send('GET', '/auth/csrf')).status).toBe(401);
  });

  it('answers in Spanish with Accept-Language: es', async () => {
    const w = await world();
    const res = await w.send('POST', '/auth/forgot-password', { body: { email: 'a@b.co' }, headers: { 'Accept-Language': 'es' } });
    expect((await w.json(res)).message).toBe('Si existe una cuenta con ese correo, te enviamos un enlace para restablecer la contraseña.');
  });

  it('a weak password is refused at once, with the policy message', async () => {
    const w = await world();
    const res = await w.send('POST', '/auth/register', { body: { email: 'ana@example.com', password: 'password1234' } });
    expect(res.status).toBe(422);
    expect((await w.json(res)).errors?.password?.[0]).toBe('That password is too common. Choose another one.');
  });

  it('verification.required: minting tokens needs a verified e-mail', async () => {
    const w = await world({ verificationRequired: true });
    await signUpAndIn(w, 'ana@example.com', 'ana');
    expect((await w.send('POST', '/auth/tokens', { as: 'ana', body: { name: 'cli', scopes: ['posts:read'] } })).status).toBe(403);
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

  it('kernel: false contributes nothing; authMiddlewareTable wires it by hand', async () => {
    const bare = await boot({ kernel: false });
    expect((await bare.post('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(404);
    const config = resolveAuthConfig([{ tokens: { scopes: ['posts:read'] } }], { APP_URL: APP });
    const byHand = await boot({ kernel: false }, { routes: (r) => authRoutes(r), middleware: authMiddlewareTable(config), global: ['auth.cookies', 'auth.csrf'] });
    expect((await byHand.post('/auth/register', { email: 'ana@example.com', password: PASSWORD })).status).toBe(202);
    expect((await byHand.post('/auth/login', { email: 'ana@example.com', password: PASSWORD })).headers.get('Set-Cookie')).toContain('__Host-sb_session=');
  });

  it('auth:<guard> exists only for session and token: anything else fails the kernel build', async () => {
    const w = await boot({}, { routes: (r) => void r.get('/x', () => respond(null)).middleware('auth:cookie') });
    const res = await w.post('/auth/login', { email: 'a@b.co', password: 'x' });
    expect(res.status).toBe(500);
  });
});

describe('resolveAuthConfig', () => {
  it('merges section by section over the defaults and freezes', () => {
    const c = resolveAuthConfig([{ throttle: { maxAttempts: 3 } }], { APP_URL: 'https://x.example/path' });
    expect(c.throttle).toEqual({ maxAttempts: 3, decaySeconds: 900 });
    expect(c.passwords.iterations).toBe(100_000);
    expect(c.appUrl).toBe('https://x.example');
    expect(Object.isFrozen(c.tokens.scopes)).toBe(true);
  });

  it.each([
    [{ appUrl: 'http://evil.example' }, 'appUrl'],
    [{ appUrl: 'not a url' }, 'appUrl'],
    [{ throttle: { maxAttempts: 0 } }, 'throttle.maxAttempts'],
    [{ passwords: { minLength: 4 } }, 'passwords.minLength'],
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
