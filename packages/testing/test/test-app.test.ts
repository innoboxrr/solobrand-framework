import { describe, expect, it, vi } from 'vitest';

// Unit level: fakes of the db contract and of createApplication (test/e2e.test.ts runs the real ones).
vi.mock('@solobrand/db', async () => {
  const fakes = await import('./fakes.js');
  return { createDatabase: fakes.fakeDatabase, createMigrator: fakes.fakeMigrator, dbTokens: { database: Symbol('db.database'), migrator: Symbol('db.migrator') } };
});
vi.mock('@solobrand/core', async (importOriginal) => ({
  // Keep the real module (http needs `token`, `AppError`…); fake only createApplication.
  ...(await importOriginal<typeof import('@solobrand/core')>()),
  createApplication: ({ env }: { env: Record<string, unknown> }) => {
    const bound = new Map<symbol, unknown>();
    return { env, instance: (t: symbol, v: unknown) => bound.set(t, v), make: (t: symbol) => bound.get(t) };
  },
}));

import { createSqliteD1 } from '../src/sqlite-d1.js';
import { assertDatabaseCount, assertDatabaseHas, assertJsonPath, assertStatus, assertValidationError, createTestApp, defineFactory, type TestClient } from '../src/index.js';
import { fakeKernel, migrations } from './fakes.js';

const users = defineFactory('users', (n) => ({ email: `user${n}@example.test`, name: `User ${n}` }));
const boot = (env?: Record<string, unknown>) => createTestApp({ kernel: fakeKernel, migrations, ...(env ? { env } : {}) });

describe('createTestApp', () => {
  it('gives every app a fresh D1 with the migrations applied', async () => {
    const a = await boot();
    const b = await boot();
    await users.create(a.db);
    await assertDatabaseCount(a.db, 'users', 1);
    await assertDatabaseCount(b.db, 'users', 0);
    await assertDatabaseCount(a.db, '_migrations', 3);
  });

  it('turns the testing flag on with a random key; env values win', async () => {
    const res = await (await boot({ EXTRA: 'x' })).request('/env');
    await assertJsonPath(res, 'data', { testing: '1', hasKey: true, extra: 'x' });
    const prod = await (await boot({ SOLOBRAND_TESTING: '0' })).request('/env');
    await assertJsonPath(prod, 'data.testing', '0');
  });

  it('uses env.DB when one is passed (vitest-pool-workers)', async () => {
    const d1 = createSqliteD1();
    const t = await boot({ DB: d1 });
    await users.create(t.db, { email: 'mine@x.test' });
    expect(await d1.prepare('SELECT email FROM users').first('email')).toBe('mine@x.test');
  });

  it('builds the app lazily over the same env with the db bound', async () => {
    const t = await boot();
    expect(t.app.env['SOLOBRAND_TESTING']).toBe('1');
    expect(t.app).toBe(t.app);
  });

  it('json sugar: POST by default, JSON body, content-type and accept', async () => {
    const t = await boot();
    const res = await t.request('/echo', { json: { a: 1 } });
    await assertStatus(res, 200);
    await assertJsonPath(res, 'data.method', 'POST');
    await assertJsonPath(res, 'data.body', '{"a":1}');
    await assertJsonPath(res, 'data.headers.content-type', 'application/json');
    await assertJsonPath(res, 'data.headers.accept', 'application/json');
    await assertJsonPath(res, 'data.headers.origin', 'https://app.test');
    expect(await res.text()).toContain('"method":"POST"'); // body can be read again
  });

  it('keeps cookies between calls and sends the CSRF token back like a browser', async () => {
    const t = await boot();
    await users.create(t.db, { email: 'ana@x.test' });
    await assertStatus(await t.request('/login', { json: { email: 'ana@x.test' } }), 200);
    expect((t as TestClient).cookies.get('__Host-sb_session')).not.toBeNull();
    await assertJsonPath(await t.request('/me'), 'data.email', 'ana@x.test');
    const created = await t.request('/posts', { json: { title: 'Hola' } });
    await assertStatus(created, 201);
    await assertDatabaseHas(t.db, 'posts', { title: 'Hola', published: false });
    // waitUntil work has finished before request() resolves
    await assertDatabaseHas(t.db, 'audit', { event: 'post.created:1' });
    // logout clears the cookie (Max-Age=0): the next call is anonymous
    await assertStatus(await t.request('/logout', { method: 'POST' }), 204);
    await assertStatus(await t.request('/me'), 401);
  });

  it('a wrong CSRF header given explicitly is respected (so CSRF can be tested)', async () => {
    const t = await boot();
    await users.create(t.db, { email: 'ana@x.test' });
    await t.request('/login', { json: { email: 'ana@x.test' } });
    await assertStatus(await t.request('/posts', { json: { title: 'x' }, headers: { 'x-csrf-token': 'forged' } }), 419);
  });

  it('anotherClient() is another browser: no cookies, no principal, same db', async () => {
    const t = await boot();
    await users.create(t.db, { email: 'ana@x.test' });
    await t.request('/login', { json: { email: 'ana@x.test' } });
    const other = t.anotherClient();
    await assertStatus(await other.request('/me'), 401);
    expect(other.db).toBe(t.db);
    t.actingAs({ id: 1, email: 'ana@x.test' });
    await assertStatus(await t.anotherClient().request('/me'), 401);
  });

  it('actingAs(): session principal by default, token principal with scopes', async () => {
    const t = await boot();
    const user = await users.create(t.db);
    expect(t.actingAs(user)).toBe(t);
    const me = await t.request('/me');
    await assertJsonPath(me, 'data.id', user.id);
    await assertJsonPath(me, 'data.via', 'session');
    await assertJsonPath(me, 'data.scopes', '*');
    await assertStatus(await t.request('/posts', { json: { title: 'via hook' } }), 201);

    t.actingAs(user, { via: 'token', scopes: ['posts:read'] });
    await assertJsonPath(await t.request('/me'), 'data.scopes', ['posts:read']);
    await assertStatus(await t.request('/posts', { json: { title: 'no scope' } }), 403);

    t.actingAs({ ...user, email_verified_at: null } as { id: number; email: string });
    await assertJsonPath(await t.request('/me'), 'data.emailVerifiedAt', null);
  });

  it('SECURITY: actingAs() is ignored when the app does not run with SOLOBRAND_TESTING=1', async () => {
    for (const flag of ['0', 'true', '']) {
      const t = await boot({ SOLOBRAND_TESTING: flag });
      const user = await users.create(t.db);
      t.actingAs(user);
      await assertStatus(await t.request('/me'), 401);
    }
  });

  it('SECURITY: actingAs() headers from one app do not work on another app (different key)', async () => {
    const a = await boot();
    const b = await boot();
    const user = await users.create(b.db);
    a.actingAs(user);
    const res = await a.request('/me');
    await assertStatus(res, 200);
    // replay a's headers against b's kernel: b has its own random key
    const replay = await fakeKernel({ ...b.app.env }).fetch(
      new Request('https://app.test/me', { headers: { 'x-solobrand-test-principal': btoa(JSON.stringify({ id: user.id, email: user.email, emailVerifiedAt: null, via: 'session', scopes: '*' })).replace(/=+$/, ''), 'x-solobrand-test-key': String(a.app.env['SOLOBRAND_TEST_KEY']) } }),
      b.app.env,
      {} as ExecutionContext,
    );
    expect(replay.status).toBe(401);
  });

  it('assertValidationError finds the field', async () => {
    const t = await boot();
    t.actingAs(await users.create(t.db));
    const res = await t.request('/posts', { json: {} });
    await assertValidationError(res, 'title');
    await assertValidationError(res, 'title', 'validation.required');
  });
});
