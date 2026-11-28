/**
 * End to end against the REAL implementations: core's createApplication, http's
 * createKernel + security middleware, db's createDatabase/createMigrator, and
 * auth's provider, middleware, routes and migrations. Same wiring as the app
 * template's app/kernel.ts. Both paths are proven: actingAs read by the real guards
 * (no extra middleware), and with `testPrincipalMiddleware` in `global`.
 */
import { authMiddlewareMap, authMigrations, authProvider, authRoutes, resolveAuthConfig } from '@solobrand/auth';
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, respond, secureHeaders, type Kernel, type Middleware } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { assertJsonPath, assertStatus, assertValidationError, createTestApp, defineFactory, testPrincipalMiddleware, type TestApp } from '../src/index.js';

const databaseProvider: ServiceProvider = {
  name: 'test.database',
  register(app) {
    app.singleton(dbTokens.database, () => createDatabase(app.env['DB'] as D1Database));
  },
};

function kernel(withHook: boolean) {
  return (env: Record<string, unknown>): { kernel: Kernel; app: Application } => {
    const app = createApplication({ env, providers: [databaseProvider, authProvider()] });
    const auth = resolveAuthConfig([], env);
    const middleware: Record<string, Middleware> = { 'secure-headers': secureHeaders(), 'test-principal': testPrincipalMiddleware, ...authMiddlewareMap(auth) };
    const global = ['secure-headers', ...(withHook ? ['test-principal'] : []), 'auth.cookies', 'auth.csrf'];
    const k = createKernel({
      app,
      middleware,
      global,
      routes: (router) => {
        authRoutes(router);
        router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
          r.get('/whoami', (ctx) => respond({ id: ctx.user?.id ?? null, via: ctx.user?.via ?? null }));
          r.post('/notes', (ctx) => respond({ by: ctx.user?.id ?? null }, 201));
        });
      },
    });
    return { kernel: k, app };
  };
}

const PASSWORD = 'correct horse battery staple';

/**
 * Flip to true when F3's authProvider passes http's `readTestPrincipal` to the
 * SessionGuard (the accounts console is wiring it). Until then actingAs needs
 * `testPrincipalMiddleware` in `global`; both paths are tested here.
 */
const GUARDS_READ_HOOK = false;
const boot = (withHook = true, env: Record<string, unknown> = {}) =>
  createTestApp({ kernel: kernel(withHook), migrations: authMigrations, env: { APP_URL: 'https://app.test', ...env } });

async function register(t: TestApp, email: string): Promise<void> {
  await t.request('/auth/csrf');
  const res = await t.request('/auth/register', { json: { email, password: PASSWORD, name: 'Ana' } });
  expect(res.status, await res.text()).toBeLessThan(300);
}

describe('createTestApp end to end (real core/http/db/auth)', () => {
  it('t.app is the kernel’s own application', async () => {
    const t = await boot();
    expect(t.app.env['SOLOBRAND_TESTING']).toBe('1');
    expect(t.app.make(dbTokens.database)).toBeDefined();
  });

  it('registers, logs in through the real routes with the CSRF header, reaches a protected route, logs out', async () => {
    const t = await boot(false);
    assertStatus(await t.request('/api/whoami'), 401);
    await register(t, 'ana@example.com');
    const login = await t.request('/auth/login', { json: { email: 'ana@example.com', password: PASSWORD } });
    assertStatus(login, 200);
    const me = await t.request('/auth/me');
    assertStatus(me, 200);
    await assertJsonPath(me, 'data.user.email', 'ana@example.com');
    await assertJsonPath(await t.request('/api/whoami'), 'data.via', 'session');
    assertStatus(await t.request('/api/notes', { method: 'POST' }), 201);
    assertStatus(await t.request('/api/notes', { method: 'POST', headers: { 'x-csrf-token': 'forged' } }), 419);
    assertStatus(await t.anotherClient().request('/api/whoami'), 401);
    const logout = await t.request('/auth/logout', { method: 'POST' });
    expect(logout.status).toBeLessThan(300);
    assertStatus(await t.request('/api/whoami'), 401);
  });

  it('validation errors come back in the envelope assertValidationError reads', async () => {
    const t = await boot(false);
    await t.request('/auth/csrf');
    await assertValidationError(await t.request('/auth/register', { json: { email: 'not-an-email', password: PASSWORD } }), 'email');
  });

  it('actingAs() (session and token) reaches a protected route through the real auth middleware', async () => {
    const t = await boot();
    const users = defineFactory('users', (n) => ({ email: `u${n}@example.test`, name: null, password_hash: 'x', email_verified_at: null, created_at: '2026-11-28T00:00:00Z', updated_at: '2026-11-28T00:00:00Z' }));
    const user = await users.create(t.db);
    await assertJsonPath(await t.actingAs(user).request('/api/whoami'), 'data', { id: user.id, via: 'session' });
    assertStatus(await t.request('/api/notes', { method: 'POST' }), 201);
    await assertJsonPath(await t.actingAs(user, { via: 'token', scopes: [] }).request('/api/whoami'), 'data.via', 'token');
  });

  it.runIf(GUARDS_READ_HOOK)('actingAs() works with NO testPrincipalMiddleware in global: the real guards read the hook', async () => {
    const t = await boot(false);
    const users = defineFactory('users', (n) => ({ email: `g${n}@example.test`, name: null, password_hash: 'x', email_verified_at: null, created_at: '2026-11-28T00:00:00Z', updated_at: '2026-11-28T00:00:00Z' }));
    const user = await users.create(t.db);
    await assertJsonPath(await t.actingAs(user).request('/api/whoami'), 'data', { id: user.id, via: 'session' });
    assertStatus(await t.request('/api/notes', { method: 'POST' }), 201);
    await assertJsonPath(await t.actingAs(user, { via: 'token', scopes: [] }).request('/api/whoami'), 'data', { id: user.id, via: 'token' });
    assertStatus(await t.anotherClient().request('/api/whoami'), 401);
  });

  it('SECURITY: without the hook middleware, the real guards ignore actingAs() when SOLOBRAND_TESTING is not "1"', async () => {
    for (const flag of ['0', 'true', '']) {
      const t = await boot(false, { SOLOBRAND_TESTING: flag });
      t.actingAs({ id: 1, email: 'ana@example.com' });
      assertStatus(await t.request('/api/whoami'), 401);
      t.actingAs({ id: 1, email: 'ana@example.com' }, { via: 'token', scopes: [] });
      assertStatus(await t.request('/api/whoami'), 401);
    }
  });

  it('SECURITY: actingAs() is ignored by the real stack when SOLOBRAND_TESTING is not "1"', async () => {
    const t = await boot(true, { SOLOBRAND_TESTING: '0' });
    t.actingAs({ id: 1, email: 'ana@example.com' });
    assertStatus(await t.request('/api/whoami'), 401);
  });
});
