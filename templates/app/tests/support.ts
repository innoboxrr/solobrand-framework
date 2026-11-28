// Written once by @solobrand/generator; from here on it is yours.
// Users sign in for real (POST /auth/register + /auth/login): the session cookie and its
// CSRF token are the ones production uses, so the tests cover auth end to end.
// Same exports as the generator's version (makeApp, createUser, signIn, tokenFor, PASSWORD), plus
// registerAndLogin; `allMigrations` = the auth tables + the app's own.
import { createTestApp, type TestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';

export const PASSWORD = 'correct horse battery staple 42';

/** Links in test mails point at localhost. */
export const TEST_ENV: Record<string, unknown> = { APP_URL: 'http://localhost:8787' };

export async function makeApp(env: Record<string, unknown> = {}): Promise<TestApp> {
  return createTestApp({ kernel, migrations: allMigrations, env: { ...TEST_ENV, ...env } });
}

/** Registers a user through /auth/register (on a throwaway client) and returns its id. */
export async function createUser(t: TestApp, email: string): Promise<{ id: number; email: string }> {
  const res = await t.anotherClient().request('/auth/register', { method: 'POST', json: { email, password: PASSWORD } });
  if (res.status !== 202) throw new Error(`register ${email}: ${res.status} ${await res.text()}`);
  const row = await t.db.first<{ id: number }>('select id from users where email = ?', [email]);
  if (row === null) throw new Error(`register ${email}: no user row`);
  return { id: row.id, email };
}

/** Logs `client` in as `user` (session cookie + CSRF token kept by the client). */
export async function signIn(client: TestApp, user: { email: string }): Promise<TestApp> {
  const res = await client.request('/auth/login', { method: 'POST', json: { email: user.email, password: PASSWORD } });
  if (res.status !== 200) throw new Error(`login ${user.email}: ${res.status} ${await res.text()}`);
  return client;
}

/** A real API token for `user` with exactly `scopes` (issued on a separate client). */
export async function tokenFor(t: TestApp, user: { email: string }, scopes: readonly string[]): Promise<string> {
  const client = await signIn(t.anotherClient(), user);
  const res = await client.request('/auth/tokens', { method: 'POST', json: { name: 'test', scopes } });
  if (res.status !== 201) throw new Error(`token: ${res.status} ${await res.text()}`);
  return (await res.json<{ data: { token: string } }>()).data.token;
}

/** Registers and logs in on this same client (it keeps the session cookie). */
export async function registerAndLogin(t: TestApp, email = 'ana@example.com'): Promise<void> {
  await t.request('/auth/csrf');
  const res = await t.request('/auth/register', { method: 'POST', json: { email, password: PASSWORD, name: 'Ana' } });
  if (res.status >= 300) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  await signIn(t, { email });
}
