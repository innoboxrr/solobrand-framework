/**
 * Smoke tests: authentication comes done. They run against the real kernel
 * and a fresh D1 per test; if one fails, the framework wiring is broken,
 * not your code.
 */
import { assertStatus } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { createApp } from '../bootstrap/app.js';
import { authConfig } from '../config/auth.js';
import { PASSWORD, makeApp, registerAndLogin } from './support.js';

describe('auth', () => {
  it('the API answers health without a session', async () => {
    const t = await makeApp();
    const res = await t.request('/api/health');
    assertStatus(res, 200);
    expect(await res.json()).toEqual({ data: { status: 'ok' } });
  });

  it('a guest is refused /auth/me with 401', async () => {
    const t = await makeApp();
    assertStatus(await t.request('/auth/me'), 401);
  });

  it('registers, logs in, sees itself and logs out', async () => {
    const t = await makeApp();
    await registerAndLogin(t, 'ana@example.com');

    const me = await t.request('/auth/me');
    assertStatus(me, 200);
    const body = await me.json<{ data: { user: { email: string; password_hash?: unknown } } }>();
    expect(body.data.user.email).toBe('ana@example.com');
    expect(body.data.user).not.toHaveProperty('password_hash');

    assertStatus(await t.request('/auth/logout', { method: 'POST' }), 200);
    assertStatus(await t.request('/auth/me'), 401);
  });

  it('a wrong password does not log in', async () => {
    const t = await makeApp();
    await registerAndLogin(t, 'ana@example.com');
    const other = t.anotherClient();
    await other.request('/auth/csrf');
    const res = await other.request('/auth/login', { method: 'POST', json: { email: 'ana@example.com', password: 'not the password at all' } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    assertStatus(await other.request('/auth/me'), 401);
  });

  it('another browser does not share the session', async () => {
    const t = await makeApp();
    await registerAndLogin(t);
    assertStatus(await t.anotherClient().request('/auth/me'), 401);
  });

  it('forgot-password answers the same for a known and an unknown e-mail', async () => {
    const t = await makeApp();
    await registerAndLogin(t, 'ana@example.com');
    const a = t.anotherClient();
    await a.request('/auth/csrf');
    const known = await a.request('/auth/forgot-password', { method: 'POST', json: { email: 'ana@example.com' } });
    const unknown = await a.request('/auth/forgot-password', { method: 'POST', json: { email: 'nobody@example.com' } });
    expect(known.status).toBe(unknown.status);
    expect(await known.text()).toBe(await unknown.text());
  });

  it('a logged-in write without the CSRF token is refused (419)', async () => {
    const t = await makeApp();
    await registerAndLogin(t);
    const res = await t.request('/auth/logout', { method: 'POST', headers: { 'x-csrf-token': 'forged' } });
    assertStatus(res, 419);
    assertStatus(await t.request('/auth/me'), 200);
  });

  it('a short password is refused with 422', async () => {
    const t = await makeApp();
    await t.request('/auth/csrf');
    const res = await t.request('/auth/register', { method: 'POST', json: { email: 'bob@example.com', password: 'short', name: 'Bob' } });
    assertStatus(res, 422);
    expect(PASSWORD.length).toBeGreaterThanOrEqual(createApp({ APP_URL: 'http://localhost:8787' }).config.section(authConfig).passwords.minLength);
  });

  it('responses carry the secure headers', async () => {
    const t = await makeApp();
    const res = await t.request('/api/health');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).not.toBeNull();
  });

  it('no CORS for a foreign origin by default', async () => {
    const t = await makeApp();
    const res = await t.request('/api/health', { headers: { origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });
});
