// Written once by @solobrand/generator; from here on it is yours.
/**
 * Test helpers. Each `makeApp()` is a fresh app on a fresh in-memory D1
 * with every migration applied (auth tables included).
 */
import { createTestApp, type TestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';

/** Links in test mails point at localhost. */
export const TEST_ENV: Record<string, unknown> = { APP_URL: 'http://localhost:8787' };

export async function makeApp(env: Record<string, unknown> = {}): Promise<TestApp> {
  return createTestApp({ kernel, migrations: allMigrations, env: { ...TEST_ENV, ...env } });
}

/** A user row the session/token guards can resolve (no password: use `registerAndLogin` to log in). */
export async function createUser(t: TestApp, email: string): Promise<{ id: number; email: string }> {
  const now = new Date().toISOString();
  const { lastRowId } = await t.db.execute(
    'insert into users (email, name, password_hash, email_verified_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
    [email, null, 'not-a-real-hash', now, now, now],
  );
  return { id: lastRowId ?? 0, email };
}

export const PASSWORD = 'correct horse battery staple';

/** Registers through the real endpoint; the client keeps the session cookie. */
export async function registerAndLogin(t: TestApp, email = 'ana@example.com'): Promise<void> {
  await t.request('/auth/csrf');
  const res = await t.request('/auth/register', { method: 'POST', json: { email, password: PASSWORD, name: 'Ana' } });
  if (res.status >= 300) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  const login = await t.request('/auth/login', { method: 'POST', json: { email, password: PASSWORD } });
  if (login.status !== 200) throw new Error(`login failed: ${login.status} ${await login.text()}`);
}
