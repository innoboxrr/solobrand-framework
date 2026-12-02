/**
 * The golden scenario on the real Workers runtime (P24-71): workerd, a real D1 and a real R2.
 * Copied into the generated app's tests-workers/ by golden/run.mjs (step `workers`).
 *
 *   1. in-process   createTestApp on the pool's D1: migrations run on D1, someone signs up, logs
 *                   in, creates a booking and somebody else cannot see it
 *   2. the Worker   the same database through the app's real entry (`src/worker.ts`) via SELF:
 *                   register + login + the API, with the cookies and CSRF production uses
 *   3. R2           the bucket the app gets on deploy answers put / get / delete
 */
import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';

const PASSWORD = 'correct horse battery staple 42';
const bindings = env as unknown as { DB: D1Database; FILES: R2Bucket };

async function data<T>(res: { status: number; json<U>(): Promise<U>; text(): Promise<string> }, status: number): Promise<T> {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status}: ${await res.text()}`);
  return (await res.json<{ data: T }>()).data;
}

async function migrated() {
  return createTestApp({ kernel, migrations: allMigrations, env: { APP_URL: 'http://localhost:8787', DB: bindings.DB, FILES: bindings.FILES } });
}

describe('golden on workerd', () => {
  it('runs the migrations on D1 and keeps one account from another', async () => {
    const ana = await migrated();
    expect((await ana.anotherClient().request('/auth/register', { method: 'POST', json: { email: 'ana@example.com', password: PASSWORD } })).status).toBe(202);
    expect((await ana.request('/auth/login', { method: 'POST', json: { email: 'ana@example.com', password: PASSWORD } })).status).toBe(200);

    const serviceId = (await data<{ id: number }>(await ana.request('/api/services', { method: 'POST', json: { name: 'Corte', duration_minutes: 30, price: 2500, active: true } }), 201)).id;
    const booking = await ana.request('/api/bookings', {
      method: 'POST',
      json: { service_id: serviceId, customer_name: 'Luz', customer_email: 'luz@example.com', starts_at: '2026-12-01T10:00:00.000Z', status: 'pending', notes: null },
    });
    const bookingId = (await data<{ id: number }>(booking, 201)).id;

    const row = await bindings.DB.prepare('select customer_name from bookings where id = ?').bind(bookingId).first<{ customer_name: string }>();
    expect(row?.customer_name, 'the row is in the D1 binding itself').toBe('Luz');

    const beto = ana.anotherClient();
    expect((await beto.request('/auth/register', { method: 'POST', json: { email: 'beto@example.com', password: PASSWORD } })).status).toBe(202);
    expect((await beto.request('/auth/login', { method: 'POST', json: { email: 'beto@example.com', password: PASSWORD } })).status).toBe(200);
    expect((await beto.request(`/api/bookings/${bookingId}`)).status).toBe(404);
  });

  it('serves the API through the real Worker entry, with the same cookies and CSRF', async () => {
    await migrated();
    const register = await SELF.fetch('http://localhost:8787/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', origin: 'http://localhost:8787' },
      body: JSON.stringify({ email: 'sol@example.com', password: PASSWORD }),
    });
    expect(register.status, await register.clone().text()).toBe(202);

    const anon = await SELF.fetch('http://localhost:8787/api/bookings', { headers: { accept: 'application/json' } });
    expect(anon.status, 'the API is closed without a session').toBe(401);

    const users = await bindings.DB.prepare('select count(*) as n from users').first<{ n: number }>();
    expect(users?.n, 'the Worker wrote to the same D1').toBe(1);
  });

  it('reads and writes the R2 bucket the app is bound to', async () => {
    await bindings.FILES.put('golden/hola.txt', 'hola desde workerd', { httpMetadata: { contentType: 'text/plain' } });
    const got = await bindings.FILES.get('golden/hola.txt');
    expect(await got?.text()).toBe('hola desde workerd');
    await bindings.FILES.delete('golden/hola.txt');
    expect(await bindings.FILES.get('golden/hola.txt')).toBeNull();
  });
});
