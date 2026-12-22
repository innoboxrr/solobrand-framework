/**
 * The golden scenario on the real Workers runtime (P24-71): workerd, a real D1 and a real R2.
 * Copied into the generated app's tests-workers/ by golden/run.mjs (step `workers`).
 *
 *   1. in-process   createTestApp on the pool's D1: migrations run on D1, someone signs up, logs
 *                   in, creates a booking and somebody else cannot see it
 *   2. the Worker   the same database through the app's real entry (`src/worker.ts`) via SELF:
 *                   register + login + the API, with the cookies and CSRF production uses
 *   3. OAuth        a person connects an AI client to the app's own MCP by signing in: discovery,
 *                   registration, consent, tokens, a tool over /mcp, rotation (P26-22-F2)
 *   4. automations  an event and the real cron leave runs in D1, and a manager's yes runs them once
 *   5. the cron    what a tick costs with nothing to do, and that it does resend a kept event
 *   6. R2           the bucket the app gets on deploy answers put / get / delete
 */
import { SELF, createExecutionContext, createScheduledController, env, waitOnExecutionContext } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createTestApp } from '@solobrand/testing';
import { kernel } from '../app/kernel.js';
import { allMigrations } from '../database/index.js';
import worker from '../src/worker.js';

const PASSWORD = 'correct horse battery staple 42';
const bindings = env as unknown as { DB: D1Database; FILES: R2Bucket };

async function data<T>(res: { status: number; json<U>(): Promise<U>; text(): Promise<string> }, status: number): Promise<T> {
  if (res.status !== status) throw new Error(`expected ${status}, got ${res.status}: ${await res.text()}`);
  return (await res.json<{ data: T }>()).data;
}

async function migrated(more: Record<string, unknown> = {}) {
  return createTestApp({ kernel, migrations: allMigrations, env: { APP_URL: 'http://localhost:8787', DB: bindings.DB, FILES: bindings.FILES, ...more } });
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

  it('connects an AI client by OAuth to the app’s MCP, through the real Worker and D1', async () => {
    const origin = 'http://localhost:8787';
    const t = await migrated();
    await t.anotherClient().request('/auth/register', { method: 'POST', json: { email: 'ana@example.com', password: PASSWORD } });
    // The owner's switch, as SoloBrand's console leaves it.
    await bindings.DB.prepare('create table if not exists sb_mcp_settings (audience text primary key not null, enabled integer not null, updated_at integer not null)').run();
    await bindings.DB.prepare("insert into sb_mcp_settings values ('team', 1, 0), ('customers', 1, 0)").run();

    const server = await (await SELF.fetch(`${origin}/.well-known/oauth-authorization-server`)).json<Record<string, string>>();
    const redirect = 'http://localhost:3118/callback';
    const client = await (await SELF.fetch(server['registration_endpoint'] ?? '', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude Code', redirect_uris: [redirect] }) })).json<{ client_id: string }>();
    const verifier = 'v'.repeat(43);
    const challenge = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const url = `${server['authorization_endpoint']}?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', resource: `${origin}/mcp` })}`;

    const post = (fields: [string, string][], cookie = '') =>
      SELF.fetch(url, { method: 'POST', redirect: 'manual', headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) }, body: new URLSearchParams(fields).toString() });
    const login = await post([['decision', 'login'], ['email', 'ana@example.com'], ['password', PASSWORD]]);
    expect(login.status, await login.clone().text()).toBe(303);
    const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const page = await (await SELF.fetch(url, { headers: { cookie } })).text();
    const scopes = [...page.matchAll(/name="scope" value="([^"]*)"/g)].map((m): [string, string] => ['scope', m[1] ?? '']);
    expect(scopes.length).toBeGreaterThan(0);
    const back = await (await post([['_token', /name="_token" value="([^"]*)"/.exec(page)?.[1] ?? ''], ...scopes, ['decision', 'allow']], cookie)).text();
    const code = /[?&;]code=([A-Za-z0-9_-]+)/.exec(back)?.[1] ?? '';

    const token = (fields: Record<string, string>) => SELF.fetch(server['token_endpoint'] ?? '', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: client.client_id, ...fields }).toString() });
    type Tokens = { access_token: string; refresh_token: string };
    const issued = await token({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirect });
    expect(issued.status, await issued.clone().text()).toBe(200);
    const first = await issued.json<Tokens>();
    const tools = async (bearer: string) => SELF.fetch(`${origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${bearer}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    expect(JSON.stringify(await (await tools(first.access_token)).json())).toContain('bookings.list_bookings');
    expect((await SELF.fetch(`${origin}/api/bookings`, { headers: { authorization: `Bearer ${first.access_token}` } })).status, 'only /mcp').toBe(401);

    const second = await (await token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).json<Tokens>();
    expect((await tools(second.access_token)).status).toBe(200);
    expect((await token({ grant_type: 'refresh_token', refresh_token: first.refresh_token })).status, 'a refresh token used twice').toBe(400);
    expect((await tools(second.access_token)).status, 'ends the connection').toBe(401);
  });

  it('automates: a booking and the cron of the real Worker prepare runs, and the manager’s yes runs each one once', async () => {
    const managers = { APP_MANAGERS: 'boss@example.com' };
    const t = await migrated(managers);
    await t.anotherClient().request('/auth/register', { method: 'POST', json: { email: 'boss@example.com', password: PASSWORD } });
    await bindings.DB.prepare("update users set email_verified_at = '2026-01-01T00:00:00.000Z'").run();
    await t.request('/auth/login', { method: 'POST', json: { email: 'boss@example.com', password: PASSWORD } });
    const post = <T>(path: string, json: unknown, status = 200) => t.request(path, { method: 'POST', json }).then((r) => data<T>(r, status));
    type Run = { id: number; status: string; name: string };
    const runs = async (): Promise<Run[]> => (await data<{ runs: Run[] }>(await t.request('/api/automations'), 200)).runs;

    await post('/api/automations', { name: 'Confirm', trigger: { type: 'event', event: 'booking.created' }, when: [{ field: 'data.customer_name', op: 'eq', value: 'Luz' }], action: 'bookings.update_booking', input: { id: '{{data.id}}', status: 'confirmed' } }, 201);
    const serviceId = (await post<{ id: number }>('/api/services', { name: 'Corte', duration_minutes: 30, price: 2500, active: true }, 201)).id;
    const booking = { service_id: serviceId, customer_email: 'luz@example.com', starts_at: '2026-12-01T10:00:00.000Z', status: 'pending', notes: null };
    await post('/api/bookings', { ...booking, customer_name: 'Otra' }, 201);
    const { id } = await post<{ id: number }>('/api/bookings', { ...booking, customer_name: 'Luz' }, 201);
    const [run] = await runs();
    expect(run).toMatchObject({ status: 'waiting', name: 'Confirm' });
    expect(await runs()).toHaveLength(1);
    expect(await post(`/api/automations/runs/${run?.id}/review`, {})).toMatchObject({ confirms: false, preview: { input: { status: 'confirmed' } } });
    expect(await post(`/api/automations/runs/${run?.id}/approve`, {})).toEqual({ status: 'done' });
    expect((await t.request(`/api/automations/runs/${run?.id}/approve`, { method: 'POST', json: {} })).status, 'twice').toBe(404);
    expect((await data<{ status: string }>(await t.request(`/api/bookings/${id}`), 200)).status).toBe('confirmed');

    // The same Worker SoloBrand deploys, its */5 cron: the hour's run is written once however many ticks it has.
    await post('/api/automations', { name: 'Hourly', trigger: { type: 'schedule', every: 'hourly' }, action: 'services.create_service', input: { name: 'De {{event.id}}', duration_minutes: 30, price: 100, active: true } }, 201);
    const nextHour = Date.now() + 3_600_000;
    for (const at of [nextHour, nextHour + 1000]) {
      const ctx = createExecutionContext();
      worker.scheduled(createScheduledController({ scheduledTime: new Date(at), cron: '*/5 * * * *' }), { ...env, ...managers }, ctx);
      await waitOnExecutionContext(ctx);
    }
    const hourly = (await runs()).filter((r) => r.name === 'Hourly');
    expect(hourly).toHaveLength(1);
    await post(`/api/automations/runs/${hourly[0]?.id}/approve`, {});
    const made = await bindings.DB.prepare("select count(*) as n from services where name like 'De 20%'").first<{ n: number }>();
    expect(made?.n).toBe(1);
  });

  it('a cron tick with nothing to do is two questions to D1 and no app; one with a kept CRM event sends it', async () => {
    await migrated();
    const tick = async (more: Record<string, unknown> = {}): Promise<{ statements: number; ms: number }> => {
      let statements = 0;
      const DB = new Proxy(bindings.DB, { get: (db, key) => (key === 'prepare' ? (sql: string) => (statements++, db.prepare(sql)) : typeof db[key as keyof D1Database] === 'function' ? (db[key as keyof D1Database] as () => unknown).bind(db) : db[key as keyof D1Database]) });
      const ctx = createExecutionContext();
      const from = performance.now();
      // 10:10, not the first tick of the hour: no plugin's hourly task either.
      worker.scheduled(createScheduledController({ scheduledTime: new Date('2026-12-22T10:10:00.000Z'), cron: '*/5 * * * *' }), { ...env, DB, ...more }, ctx);
      await waitOnExecutionContext(ctx);
      return { statements, ms: performance.now() - from };
    };
    const linked = { SOLOBRAND_EVENTS_URL: 'https://events.solobrand.test/v1/events', SOLOBRAND_EVENTS_KEY: 'test-only-'.padEnd(40, 'x') };
    const idle = await tick(linked);
    const samples = [];
    for (let i = 0; i < 20; i++) samples.push((await tick(linked)).ms);
    console.log(`cron tick, nothing to do: ${idle.statements} D1 statements, ${samples.sort((a, b) => a - b)[10]?.toFixed(1)} ms (median of 20)`);
    expect(idle.statements).toBe(2);

    const sent: string[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (sent.push(`${String(input)} ${String(init?.body)}`), new Response('', { status: 202 }))) as typeof fetch;
    try {
      await bindings.DB.prepare(`insert into platform_event_outbox (event_id, type, body, attempts, next_attempt_at, created_at) values ('kept-1', 'booking.created', '{"id":"kept-1"}', 1, 0, ?), ('old-1', 'booking.created', '{"id":"old-1"}', 1, 0, ?)`)
        .bind(new Date().toISOString(), new Date(Date.now() - 4 * 86_400_000).toISOString())
        .run();
      const busy = await tick(linked);
      console.log(`cron tick, one kept event: ${busy.statements} D1 statements, ${busy.ms.toFixed(1)} ms`);
    } finally {
      globalThis.fetch = real;
    }
    expect(sent).toEqual(['https://events.solobrand.test/v1/events {"id":"kept-1"}']);
    // Four days old: never sent, and its data is gone.
    expect((await bindings.DB.prepare('select event_id, body, last_error from platform_event_outbox').all()).results).toEqual([{ event_id: 'old-1', body: '', last_error: 'expired' }]);
  });

  it('reads and writes the R2 bucket the app is bound to', async () => {
    await bindings.FILES.put('golden/hola.txt', 'hola desde workerd', { httpMetadata: { contentType: 'text/plain' } });
    const got = await bindings.FILES.get('golden/hola.txt');
    expect(await got?.text()).toBe('hola desde workerd');
    await bindings.FILES.delete('golden/hola.txt');
    expect(await bindings.FILES.get('golden/hola.txt')).toBeNull();
  });
});
