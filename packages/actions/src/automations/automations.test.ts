/** Automations: what runs alone, as whom, how many times, and every way to make one act as someone else. */
import { authProvider, authTokens } from '@solobrand/auth';
import { AppError, createApplication, fakeClock, type Application, type Logger } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import { createKernel, type HttpContext, type Principal } from '@solobrand/http';
import { platformExecutionToken, platformProvider, platformToken, type EmitInput } from '@solobrand/platform';
import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ActionSpec, RegisteredAction } from '../contracts.js';
import { setCreditCap } from '../credits.js';
import { ACTION_INVOCATIONS_TABLE } from '../d1.js';
import { defineAction } from '../define.js';
import { automationsDue, SCHEDULE_TICK } from '../schedule.js';
import { fill, holds } from './definition.js';
import { automationsProvider, automationEvents, AUTOMATION_RUNS_TABLE, AUTOMATIONS_MAX, AUTOMATIONS_TABLE, RUNS_PER_HOUR, type AutomationsProviderOptions } from './index.js';
import { automationStore, type Automation } from './store.js';

type Db = Database & { raw: BetterSqlite3.Database };
function memoryDb(): Db {
  const raw = new BetterSqlite3(':memory:');
  const run = (sql: string, params: readonly unknown[] = []) => raw.prepare(sql).run(...params);
  return {
    raw,
    execute: async (sql: string, params: readonly unknown[] = []) => {
      const r = run(sql, params);
      return { changes: r.changes, lastRowId: Number(r.lastInsertRowid) };
    },
    first: async (sql: string, params: readonly unknown[] = []) => (raw.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null,
    select: async (sql: string, params: readonly unknown[] = []) => raw.prepare(sql).all(...params),
    batch: async (statements: readonly { sql: string; params?: readonly unknown[] }[]) => raw.transaction(() => statements.forEach((s) => run(s.sql, s.params)))(),
  } as unknown as Db;
}

const base = (en: string, rest: Omit<ActionSpec, 'label' | 'who'> & { who?: ActionSpec['who'] }): ActionSpec => ({ label: { es: en, en }, who: { user: true }, ...rest });

interface Note {
  readonly id: number;
  readonly user_id: number;
  readonly body: string;
}

async function world(options: Partial<AutomationsProviderOptions> = {}) {
  const db = memoryDb();
  db.raw.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, email_verified_at TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, body TEXT, tag TEXT);
    INSERT INTO users VALUES (1, 'ana@example.test', '2026-01-01'), (2, 'beto@example.test', '2026-01-01'), (3, 'carla@example.test', '2026-01-01');`);
  const clock = fakeClock('2026-12-21T10:20:00.000Z');
  const ran: { action: string; user: number | null; surface: string; input: unknown }[] = [];
  let down = 0;
  const note = (call: { principal: { id: number | null } }, action: string, surface: string, input: unknown): void => void ran.push({ action, user: call.principal.id, surface, input });
  const load = async (call: { principal: { id: number | null } }, id: string | number): Promise<Note | null> => db.first('SELECT * FROM notes WHERE id = ? AND user_id = ?', [id, call.principal.id]) as Promise<Note | null>;

  const actions: RegisteredAction<HttpContext>[] = [
    defineAction<HttpContext>(
      'notes.create_note',
      base('Create note', { input: { body: 'string|max:200', kind: 'enum:plain,todo|sometimes|nullable' }, output: { id: 'integer', body: 'string' }, risk: 'safe', autonomy: 'auto', undone_by: 'notes.delete_note', events: 'note.created' }),
      {
        handle: async (call, input) => {
          note(call, 'create', call.surface, input);
          const r = await db.execute('INSERT INTO notes (user_id, body) VALUES (?, ?)', [call.principal.id, String(input['body'])]);
          return { id: r.lastRowId, body: input['body'] };
        },
      },
    ),
    defineAction<HttpContext, Note>('notes.tag_note', base('Tag note', { record: 'Note', input: { tag: 'string|max:20' }, who: { owner: true }, risk: 'safe', autonomy: 'auto', undone_by: 'notes.tag_note', events: 'note.tagged', output: { id: 'integer' } }), {
      load,
      handle: async (call, input, n) => {
        note(call, 'tag', call.surface, { id: n?.id, ...input });
        return { id: n?.id };
      },
    }),
    // What a change is by default: prepared, and a person says yes.
    defineAction<HttpContext>('notes.publish_note', base('Publish note', { input: { body: 'string|max:200' }, risk: 'review', undone_by: 'notes.publish_note' }), { handle: (call, input) => note(call, 'publish', call.surface, input) }),
    defineAction<HttpContext, Note>('notes.delete_note', base('Delete note', { record: 'Note', who: { owner: true }, risk: 'confirm', autonomy: 'assisted', undone_by: 'irreversible' }), {
      load,
      preview: (_call, _input, n) => ({ will_delete: n?.body }),
      handle: (call, _input, n) => note(call, 'delete', call.surface, { id: n?.id }),
    }),
    defineAction<HttpContext>('notes.wipe_notes', base('Wipe notes', { risk: 'confirm', undone_by: 'irreversible' }), { handle: (call) => note(call, 'wipe', call.surface, {}) }),
    defineAction<HttpContext>('notes.export_notes', base('Export notes', { kind: 'change', risk: 'safe', autonomy: 'auto', undone_by: 'notes.export_notes', surfaces: ['ui'] }), { handle: () => ({}) }),
    defineAction<HttpContext>('notes.list_notes', base('List notes', { kind: 'read', risk: 'safe', undone_by: 'nothing' }), { handle: () => ({}) }),
    defineAction<HttpContext>('notes.write_note', base('Write note', { input: { about: 'string|max:200' }, risk: 'safe', autonomy: 'auto', undone_by: 'notes.delete_note', credits: 'metered', services: ['ai.text'] }), {
      handle: (call, input) => {
        note(call, 'write', call.surface, input);
        if (down-- > 0) throw new AppError('unavailable', 'errors.unavailable');
      },
    }),
    defineAction<HttpContext>('notes.set_key', base('Set key', { input: { api: 'string|secret' }, risk: 'safe', autonomy: 'auto', undone_by: 'notes.set_key' }), { handle: () => ({}) }),
    defineAction<HttpContext>('notes.hook_note', base('Hook note', { input: { body: 'string', pin: 'string|secret|sometimes|nullable' }, risk: 'safe', autonomy: 'auto', undone_by: 'notes.hook_note' }), { handle: () => ({}) }),
    defineAction<HttpContext>('notes.admin_note', base('Admin note', { who: { permission: 'notes.admin' }, risk: 'safe', autonomy: 'auto', undone_by: 'notes.admin_note' }), { handle: (call) => note(call, 'admin', call.surface, {}) }),
  ];
  // `auth` reads a real session: templates/app tests it. Here the one who calls is a header.
  const automations = automationsProvider({ actions, events: [{ event: 'lead.created', places: ['data.id', 'data.name'] }], middleware: [], ...options });
  const logged: string[] = [];
  const logger: Logger = { debug() {}, info() {}, warn: (m) => void logged.push(m), error: (m) => void logged.push(m) };
  const app: Application = createApplication({ logger, env: { APP_URL: 'https://notes.example.test' }, clock, providers: [authProvider({}), platformProvider(), automations] });
  app.instance(dbTokens.database, db);
  await app.boot();
  const managers = new Set([1, 2]);
  const admins = new Set([1]);
  const gate = app.make(authTokens.gate);
  gate.define('automations.manage', (u) => managers.has(u.id));
  gate.define('notes.admin', (u) => admins.has(u.id));

  const kernel = createKernel({
    app,
    // Who is calling is not what is tested here (templates/app does, with real sessions).
    middleware: {
      who: async (ctx, next) => {
        const [id, via] = (ctx.request.headers.get('X-Test-User') ?? '').split(':');
        if (id) ctx.user = { id: Number(id), email: 'x@example.test', emailVerifiedAt: '2026-01-01', via: (via ?? 'session') as Principal['via'], scopes: via === 'token' ? ['automations.manage'] : '*' };
        return next();
      },
    },
    global: ['who'],
    routes: () => {},
  });
  const later: Promise<unknown>[] = [];
  const execution = { waitUntil: (p: Promise<unknown>) => void later.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  const settle = async (): Promise<void> => {
    while (later.length > 0) await later.shift();
  };
  async function api(who: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; data: any; body: any }> {
    const request = new Request(`https://notes.example.test/api/automations${path}`, {
      method,
      headers: { 'Accept-Language': 'en', Origin: 'https://notes.example.test', ...(who !== null ? { 'X-Test-User': who } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const res = await kernel.fetch(request, {}, execution);
    const parsed = (await res.json()) as { data: unknown };
    await settle();
    return { status: res.status, data: parsed.data, body: parsed };
  }
  const runs = (): { id: number; automation_id: number; status: string; code: string | null; input: string | null; attempts: number }[] => db.raw.prepare(`SELECT * FROM ${AUTOMATION_RUNS_TABLE} ORDER BY id`).all() as never;
  let n = 0;
  return {
    app,
    db,
    clock,
    ran,
    logged,
    managers,
    admins,
    api,
    runs,
    settle,
    breakFor: (times: number) => void (down = times),
    /** Something happens in the app, in a request (or in the cron, without one). */
    async happen(type: string, data: Record<string, unknown> = {}, extra: Partial<EmitInput> = {}, inRequest = true): Promise<void> {
      const scope = app.scope();
      if (inRequest) scope.instance(platformExecutionToken, execution);
      await scope.make(platformToken).events.emit({ type, data, id: `ev-${++n}`, ...extra });
      await settle();
    },
    async tick(daily = false): Promise<void> {
      await app.events.emit(SCHEDULE_TICK, { at: clock.now(), daily });
      await settle();
    },
    async make(who: string, definition: Record<string, unknown>): Promise<number> {
      const r = await api(who, 'POST', '', { name: 'One', trigger: { type: 'event', event: 'lead.created' }, ...definition });
      expect(r.body).toMatchObject({ data: { id: expect.any(Number) } });
      return r.data.id;
    },
  };
}

const CREATE = { action: 'notes.create_note', input: { body: 'Call {{data.name}} ({{contact.email}})' } };

describe('what runs by itself', () => {
  it('an event fills the action and it runs once, as the person who made it, through the runner', async () => {
    const w = await world();
    await w.make('1', CREATE);
    await w.happen('lead.created', { name: 'Rosa' }, { contact: { email: 'rosa@example.test' }, id: 'same' });
    await w.happen('lead.created', { name: 'Rosa' }, { contact: { email: 'rosa@example.test' }, id: 'same' });
    expect(w.ran).toEqual([{ action: 'create', user: 1, surface: 'flow', input: { body: 'Call Rosa (rosa@example.test)' } }]);
    const audit = w.db.raw.prepare(`SELECT action, principal, surface, code FROM ${ACTION_INVOCATIONS_TABLE} WHERE surface = 'flow'`).all();
    expect(audit).toEqual([{ action: 'notes.create_note', principal: 'user:1', surface: 'flow', code: 'ok' }]);
    // What it was filled with is not kept once it ends.
    expect(w.runs()).toMatchObject([{ status: 'done', input: null }]);
  });

  it('only when every condition holds', async () => {
    const w = await world();
    await w.make('1', { ...CREATE, when: [{ field: 'data.total', op: 'gt', value: 100 }, { field: 'data.city', op: 'contains', value: 'mér' }] });
    await w.happen('lead.created', { total: 100, city: 'Mérida' });
    await w.happen('lead.created', { total: 'x', city: 'Mérida' });
    await w.happen('lead.created', { total: 500, city: 'Lima' });
    await w.happen('lead.created', { total: 500 });
    expect(w.ran).toHaveLength(0);
    await w.happen('lead.created', { total: 101, city: 'Mérida' });
    expect(w.ran).toHaveLength(1);
  });

  it('without a request to go on after, the run waits written and the cron takes it', async () => {
    const w = await world();
    await w.make('1', CREATE);
    await w.happen('lead.created', { name: 'Rosa' }, {}, false);
    expect(w.ran).toHaveLength(0);
    expect(w.runs()).toMatchObject([{ status: 'queued' }]);
    await w.tick();
    await w.tick();
    expect(w.ran).toHaveLength(1);
  });

  it('a schedule runs once in its hour or day, from the next one on, even if the exact tick was missed', async () => {
    const w = await world();
    await w.make('1', { trigger: { type: 'schedule', every: 'hourly' }, action: 'notes.create_note', input: { body: 'h {{event.at}}' } });
    await w.make('1', { trigger: { type: 'schedule', every: 'daily', hour: 9 }, action: 'notes.create_note', input: { body: 'd9' } });
    await w.make('1', { trigger: { type: 'schedule', every: 'daily', hour: 12 }, action: 'notes.create_note', input: { body: 'd12' } });
    const bodies = (): string[] => w.ran.splice(0).map((r) => String((r.input as { body: string }).body));
    await w.tick(); // 10:20, the hour they were made in
    expect(bodies()).toEqual([]);
    w.clock.advance(50 * 60_000); // 11:10
    await w.tick();
    await w.tick();
    expect(bodies()).toEqual(['h 2026-12-21T11:10:00.000Z']);
    w.clock.advance(2 * 3_600_000); // 13:10
    await w.tick();
    expect(bodies().sort()).toEqual(['d12', 'h 2026-12-21T13:10:00.000Z']);
    w.clock.advance(20 * 3_600_000); // 09:10 the next day
    await w.tick();
    expect(bodies().sort()).toEqual(['d9', 'h 2026-12-22T09:10:00.000Z']);
  });

  it('an event nobody declared, and one from an automation that is off, start nothing', async () => {
    const w = await world();
    const id = await w.make('1', CREATE);
    await w.happen('other.created', {});
    expect((await w.api('1', 'POST', `/${id}/switch`, { enabled: false })).data).toEqual({ id, enabled: false });
    await w.happen('lead.created', { name: 'x' });
    expect(w.runs()).toEqual([]);
  });

  it('what is not there now is tried again, three times, with the same key; anything else is not', async () => {
    const w = await world();
    await setCreditCap(w.db, 'notes.write_note', { daily: 100, perCall: 10 });
    await w.make('1', { action: 'notes.write_note', input: { about: '{{data.name}}' } });
    w.breakFor(5);
    await w.happen('lead.created', { name: 'x' });
    expect(w.runs()).toMatchObject([{ status: 'queued', attempts: 1 }]);
    await w.tick();
    expect(w.ran).toHaveLength(1); // not yet
    w.clock.advance(5 * 60_000);
    await w.tick();
    w.clock.advance(10 * 60_000);
    await w.tick();
    w.clock.advance(3_600_000);
    await w.tick();
    expect(w.ran).toHaveLength(3);
    expect(w.runs()).toMatchObject([{ status: 'failed', code: 'unavailable', attempts: 3 }]);
    // An answer that will not change: once.
    await w.make('1', { action: 'notes.tag_note', input: { id: '{{data.id}}', tag: 'new' } });
    await w.happen('lead.created', { id: 99, name: 'x' });
    expect(w.runs().at(-1)).toMatchObject({ status: 'failed', code: 'not_found', attempts: 1 });
  });
});

describe('what plugins tell each other inside the app', () => {
  const plugins = [{ events: { emits: ['orders.paid', 'note.created'] } }];

  it('starts an automation too, without its secrets, from the next tick; a told event is one, however it is told', async () => {
    const w = await world({ plugins });
    await w.make('1', { trigger: { type: 'event', event: 'orders.paid' }, when: [{ field: 'data.total.minor', op: 'gt', value: 100 }], action: 'notes.create_note', input: { body: 'Order {{data.orderId}} {{data.token}}' } });
    await w.app.events.emit('orders.paid', { orderId: 7, total: { minor: 500, currency: 'MXN' }, token: 'x' });
    await w.app.events.emit('orders.paid', { orderId: 8, total: { minor: 50 } });
    await w.app.events.emit('orders.paid', 'nothing');
    expect(w.runs()).toMatchObject([{ status: 'queued' }]);
    await w.tick();
    expect(w.ran).toMatchObject([{ user: 1, surface: 'flow', input: { body: 'Order 7 ' } }]);
  });

  it('an event an action already sends to the CRM is not heard twice', async () => {
    const w = await world({ plugins });
    await w.make('1', { trigger: { type: 'event', event: 'note.created' }, action: 'notes.publish_note', input: { body: 'x' } });
    await w.app.events.emit('note.created', { id: 1 });
    expect(w.runs()).toEqual([]);
    await w.happen('note.created', { id: 1 });
    expect(w.runs()).toHaveLength(1);
  });

  it('never in a circle either: what an action tells carries the automations that led to it', async () => {
    const tell = defineAction<HttpContext>('orders.tell_order', base('Tell', { risk: 'safe', autonomy: 'auto', undone_by: 'orders.tell_order' }), {
      handle: async (call) => {
        await call.context.app.events.emit('orders.paid', { orderId: 1 });
      },
    });
    const w = await world({ plugins, actions: [tell] });
    await w.make('1', { trigger: { type: 'event', event: 'orders.paid' }, action: 'orders.tell_order' });
    await w.app.events.emit('orders.paid', { orderId: 1 });
    for (let i = 0; i < 4; i++) await w.tick();
    expect(w.runs()).toHaveLength(1);
    expect(w.logged).toContain('automations.circle');
  });

  it('shows the names of the fields it has seen, never what they hold', async () => {
    const w = await world({ plugins });
    const places = async (): Promise<unknown> => (await w.api('1', 'GET', '')).data.events.find((e: { event: string }) => e.event === 'orders.paid');
    expect(await places()).toEqual({ event: 'orders.paid', places: [] });
    await w.app.events.emit('orders.paid', { orderId: 7, total: { minor: 500, currency: 'MXN' }, 'bad key': 1, password: 'x' });
    await w.app.events.emit('orders.paid', { orderId: 8, email: 'a@example.test' });
    await w.app.events.emit('orders.paid', { orderId: 9 });
    expect(await places()).toEqual({ event: 'orders.paid', places: ['data.orderId', 'data.total.minor', 'data.total.currency', 'data.email'] });
    expect(JSON.stringify(w.db.raw.prepare('SELECT * FROM sb_automation_events').all())).not.toMatch(/500|MXN|a@example/);
  });
});

describe('what waits for its person', () => {
  it('a change is prepared and runs with their click, once; the person sees what it would do now', async () => {
    const w = await world();
    await w.make('1', { action: 'notes.publish_note', input: { body: 'Hi {{data.name}}' } });
    await w.happen('lead.created', { name: 'Rosa' });
    await w.tick();
    expect(w.ran).toEqual([]);
    expect((await w.api('1', 'GET', '/access')).data).toEqual({ enabled: true, waiting: 1 });
    const [run] = w.runs();
    expect((await w.api('1', 'POST', `/runs/${run?.id}/review`)).data).toEqual({ confirms: false, preview: { action: 'notes.publish_note', input: { body: 'Hi Rosa' } } });
    const both = await Promise.all([w.api('1', 'POST', `/runs/${run?.id}/approve`, {}), w.api('1', 'POST', `/runs/${run?.id}/approve`, {})]);
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect([404, 409]).toContain(both.find((r) => r.status !== 200)?.status);
    expect(w.ran).toEqual([{ action: 'publish', user: 1, surface: 'flow', input: { body: 'Hi Rosa' } }]);
    expect(w.runs()).toMatchObject([{ status: 'done', input: null }]);
  });

  it('what cannot be undone needs the confirmation of exactly what was reviewed', async () => {
    const w = await world();
    w.db.raw.exec("INSERT INTO notes (user_id, body) VALUES (1, 'mine'), (1, 'other')");
    await w.make('1', { action: 'notes.delete_note', input: { id: '{{data.id}}' } });
    await w.happen('lead.created', { id: 1 });
    await w.happen('lead.created', { id: 2 });
    const [one, two] = w.runs();
    // A click without the review, or with another's.
    const blind = await w.api('1', 'POST', `/runs/${one?.id}/approve`, {});
    expect(blind.data).toMatchObject({ status: 'waiting', error: { code: 'confirmation_invalid' } });
    const other = (await w.api('1', 'POST', `/runs/${two?.id}/review`)).data;
    expect(other).toMatchObject({ confirms: true, preview: { will_delete: 'other' } });
    expect((await w.api('1', 'POST', `/runs/${one?.id}/approve`, { confirmation_id: other.confirmation_id })).data.status).toBe('waiting');
    expect(w.ran).toEqual([]);
    const seen = (await w.api('1', 'POST', `/runs/${one?.id}/review`)).data;
    expect((await w.api('1', 'POST', `/runs/${one?.id}/approve`, { confirmation_id: seen.confirmation_id })).data).toEqual({ status: 'done' });
    expect(w.ran).toMatchObject([{ action: 'delete', user: 1, input: { id: 1 } }]);
  });

  it('declined, forgotten for a week, or changed meanwhile: it never runs', async () => {
    const w = await world();
    const id = await w.make('1', { action: 'notes.publish_note', input: { body: 'a' } });
    await w.happen('lead.created');
    await w.happen('lead.created');
    await w.happen('lead.created');
    const ids = w.runs().map((r) => r.id);
    expect((await w.api('1', 'POST', `/runs/${ids[0]}/decline`)).data).toEqual({ status: 'declined' });
    expect((await w.api('1', 'POST', `/runs/${ids[0]}/approve`, {})).status).toBe(404);
    w.db.raw.exec(`UPDATE ${AUTOMATION_RUNS_TABLE} SET created_at = created_at - 8 * 86400000 WHERE id = ${ids[1]}`);
    await w.tick();
    expect((await w.api('1', 'PUT', `/${id}`, { name: 'One', trigger: { type: 'event', event: 'lead.created' }, action: 'notes.publish_note', input: { body: 'b' } })).status).toBe(200);
    expect(w.runs().map((r) => r.status)).toEqual(['declined', 'expired', 'cancelled']);
    expect((await w.api('1', 'POST', `/runs/${ids[2]}/approve`, {})).status).toBe(404);
    expect(w.ran).toEqual([]);
  });
});

describe('attacks', () => {
  it('nobody acts as someone else: not by editing, turning on, reviewing, answering or reading theirs', async () => {
    const w = await world();
    const id = await w.make('1', { action: 'notes.publish_note', input: { body: 'a' } });
    await w.happen('lead.created');
    const [run] = w.runs();
    const mine = { name: 'Mine', trigger: { type: 'event', event: 'lead.created' }, ...CREATE };
    // Beto manages the app too.
    expect((await w.api('2', 'PUT', `/${id}`, mine)).status).toBe(403);
    for (const what of ['review', 'approve', 'decline']) expect((await w.api('2', 'POST', `/runs/${run?.id}/${what}`, {})).status, what).toBe(404);
    const seen = (await w.api('2', 'GET', '')).data;
    expect(seen.automations).toMatchObject([{ id, mine: false, by: 'ana@example.test' }]);
    // He may stop it; only she sets it going again.
    expect((await w.api('2', 'POST', `/${id}/switch`, { enabled: false })).status).toBe(200);
    expect((await w.api('2', 'POST', `/${id}/switch`, { enabled: true })).status).toBe(403);
    expect((await w.api('1', 'POST', `/${id}/switch`, { enabled: true })).status).toBe(200);
    expect(w.ran).toEqual([]);
  });

  it('who does not manage the app, a key, and nobody at all: nothing', async () => {
    const w = await world();
    const id = await w.make('1', CREATE);
    for (const [who, status] of [['3', 403], ['1:token', 403], [null, 401]] as const) {
      for (const [method, path] of [['GET', ''], ['POST', ''], ['PUT', `/${id}`], ['DELETE', `/${id}`], ['POST', `/${id}/switch`], ['POST', '/runs/1/approve']] as const) {
        expect((await w.api(who, method, path, method === 'POST' || method === 'PUT' ? { name: 'x', trigger: { type: 'event', event: 'lead.created' }, ...CREATE, enabled: false } : undefined)).status, `${who} ${method} ${path}`).toBe(status);
      }
      expect((await w.api(who, 'GET', '/access')).data).toEqual({ enabled: false, waiting: 0 });
    }
    expect(w.db.raw.prepare(`SELECT COUNT(*) AS n, MIN(enabled) AS on_ FROM ${AUTOMATIONS_TABLE}`).get()).toEqual({ n: 1, on_: 1 });
  });

  it('the person who left, or no longer manages the app, stops acting through it', async () => {
    for (const leave of [(w: Awaited<ReturnType<typeof world>>) => void w.managers.delete(1), (w: Awaited<ReturnType<typeof world>>) => void w.db.raw.exec('DELETE FROM users WHERE id = 1')]) {
      const w = await world();
      const id = await w.make('1', CREATE);
      leave(w);
      await w.happen('lead.created', { name: 'x' });
      await w.happen('lead.created', { name: 'y' });
      expect(w.ran).toEqual([]);
      expect(w.runs()).toMatchObject([{ status: 'failed', code: 'person' }]);
      expect((await w.api('2', 'GET', '')).data.automations).toMatchObject([{ id, enabled: false, stopped: 'person' }]);
    }
  });

  it("the app's own rule says who manages it (roles, no gate): asked with the request, and with the person of each run", async () => {
    const owners = new Set([3]);
    const w = await world({ authorize: (ctx) => ctx.user !== null && owners.has(ctx.user.id) });
    expect((await w.api('3', 'GET', '/access')).data).toEqual({ enabled: true, waiting: 0 });
    expect((await w.api(null, 'GET', '')).status).toBe(401);
    expect((await w.api('3:token', 'GET', '')).status).toBe(403);
    await w.make('3', CREATE);
    // It opens managing, and nothing else: another permission is still the gate's.
    expect((await w.api('3', 'POST', '', { name: 'x', trigger: { type: 'event', event: 'lead.created' }, action: 'notes.admin_note' })).status).toBe(422);
    await w.happen('lead.created', { name: 'x' });
    owners.delete(3);
    await w.happen('lead.created', { name: 'y' });
    expect(w.ran).toHaveLength(1);
    expect(w.runs().at(-1)).toMatchObject({ status: 'failed', code: 'person' });
  });

  it('a permission taken away after it was made is not kept by the automation', async () => {
    const w = await world();
    await w.make('1', { action: 'notes.admin_note' });
    await w.happen('lead.created');
    w.admins.delete(1);
    await w.happen('lead.created');
    expect(w.ran).toHaveLength(1);
    expect(w.runs().at(-1)).toMatchObject({ status: 'failed', code: 'forbidden' });
  });

  it("an event that names someone else's row finds nothing", async () => {
    const w = await world();
    w.db.raw.exec("INSERT INTO notes (user_id, body) VALUES (2, 'of beto')");
    await w.make('1', { action: 'notes.tag_note', input: { id: '{{data.id}}', tag: 'x' } });
    await w.happen('lead.created', { id: 1 });
    expect(w.ran).toEqual([]);
    expect(w.runs()).toMatchObject([{ status: 'failed', code: 'not_found' }]);
    // Why it failed is hers to read, not every manager's.
    const said = async (who: string): Promise<unknown> => (await w.api(who, 'GET', '')).data.runs[0].message;
    expect([await said('1'), await said('2')]).toEqual(['Not found.', null]);
  });

  it('only what its developer opened can be automated, with values it takes', async () => {
    const w = await world();
    const refused = async (definition: Record<string, unknown>, field: string): Promise<void> => {
      const r = await w.api('1', 'POST', '', { name: 'One', trigger: { type: 'event', event: 'lead.created' }, ...CREATE, ...definition });
      expect(r.status, JSON.stringify(definition)).toBe(422);
      expect(Object.keys(r.body.errors), JSON.stringify(definition)).toContain(field);
      expect(JSON.stringify(r.body.errors)).not.toContain('actions.automations.');
    };
    for (const action of ['notes.wipe_notes', 'notes.export_notes', 'notes.list_notes', 'notes.set_key', 'notes.write_note' /* no cap */, 'notes.nope_note', 'automations.approve_run', '__proto__', 7]) await refused({ action, input: {} }, 'action');
    const beto = await w.api('2', 'POST', '', { name: 'x', trigger: { type: 'event', event: 'lead.created' }, action: 'notes.admin_note' });
    expect(Object.keys(beto.body.errors)).toEqual(['action']);
    await refused({ name: ' ' }, 'name');
    await refused({ trigger: { type: 'event', event: 'user.password_reset' } }, 'trigger');
    await refused({ trigger: { type: 'schedule', every: 'minute' } }, 'trigger');
    await refused({ trigger: { type: 'schedule', every: 'daily', hour: 24 } }, 'trigger');
    await refused({ trigger: 'lead.created' }, 'trigger');
    await refused({ when: [{ field: 'data.a', op: 'matches', value: '.*' }] }, 'when');
    await refused({ when: [{ field: 'constructor.name', op: 'eq', value: 'x' }] }, 'when');
    await refused({ when: Array.from({ length: 6 }, () => ({ field: 'data.a', op: 'eq', value: 1 })) }, 'when');
    await refused({ input: {} }, 'input.body');
    await refused({ input: { body: 'x', other: 'y' } }, 'input.other');
    await refused({ input: { body: { a: 1 } } }, 'input.body');
    await refused({ input: { body: '{{process.env}}' } }, 'input.body');
    await refused({ input: { body: '{{data.name | upper}}' } }, 'input.body');
    await refused({ trigger: { type: 'schedule', every: 'hourly' }, input: { body: '{{data.name}}' } }, 'input.body');
    await refused({ action: 'notes.tag_note', input: { tag: 'x' } }, 'input.id');
    await refused({ action: 'notes.hook_note', input: { body: 'x', pin: '1234' } }, 'input.pin');
    expect((await w.api('1', 'GET', '')).data.automations).toEqual([]);
  });

  it('what an event says is data: it is never read as places, nor reaches past the event', async () => {
    const w = await world();
    await w.make('1', { action: 'notes.create_note', input: { body: '{{data.name}} {{data.constructor}}{{data.__proto__}}' } });
    await w.happen('lead.created', { name: '{{contact.email}}', secret_token: 'x' }, { contact: { email: 'a@example.test' } });
    expect(w.ran).toMatchObject([{ input: { body: '{{contact.email}} ' } }]);
  });

  it('never in a circle: neither by itself nor through others, and a long chain ends', async () => {
    const w = await world();
    await w.make('1', { trigger: { type: 'event', event: 'note.created' }, action: 'notes.create_note', input: { body: 'again' } });
    await w.make('1', { trigger: { type: 'event', event: 'note.created' }, action: 'notes.tag_note', input: { id: '{{data.id}}', tag: 'a' } });
    await w.make('1', { trigger: { type: 'event', event: 'note.tagged' }, action: 'notes.create_note', input: { body: 'from tag' } });
    await w.happen('note.created', { id: 1 });
    expect(w.ran.map((r) => r.action)).toEqual(['create', 'tag', 'tag', 'create', 'create', 'create']);
    expect(w.logged).toContain('automations.circle');
    const chains = w.db.raw.prepare(`SELECT chain FROM ${AUTOMATION_RUNS_TABLE}`).all().map((r) => JSON.parse((r as { chain: string }).chain) as number[]);
    for (const c of chains) {
      expect(new Set(c).size).toBe(c.length);
      expect(c.length).toBeLessThanOrEqual(3);
    }

    // No repeats at all: lead → A → B → C, and D would be the fourth.
    const long = await world();
    const on = (event: string, action: 'create' | 'tag', name: string) => long.make('1', { name, trigger: { type: 'event', event }, ...(action === 'create' ? { action: 'notes.create_note', input: { body: name } } : { action: 'notes.tag_note', input: { id: '{{data.id}}', tag: name } }) });
    await on('lead.created', 'create', 'A');
    await on('note.created', 'tag', 'B');
    await on('note.tagged', 'create', 'C');
    await long.happen('lead.created');
    expect(long.ran).toHaveLength(3);
    await on('note.created', 'create', 'D');
    long.ran.length = 0;
    await long.happen('lead.created');
    // D follows A (second); after C it would be fourth.
    expect(long.ran.map((r) => (r.input as { body?: string; tag?: string }).body ?? (r.input as { tag?: string }).tag).filter((x) => x === 'D')).toHaveLength(1);
  });

  it('a flood of events runs so many in an hour, and says so once', async () => {
    const w = await world();
    await w.make('1', CREATE);
    for (let i = 0; i < RUNS_PER_HOUR + 20; i++) await w.happen('lead.created', { name: 'spam' });
    expect(w.ran).toHaveLength(RUNS_PER_HOUR);
    expect(w.runs().filter((r) => r.status !== 'done')).toMatchObject([{ status: 'failed', code: 'hourly_limit' }]);
    w.clock.advance(3_600_001);
    await w.happen('lead.created', { name: 'ok' });
    expect(w.ran).toHaveLength(RUNS_PER_HOUR + 1);
  });

  it("the owner's credits, never without a cap nor past it", async () => {
    const w = await world();
    await setCreditCap(w.db, 'notes.write_note', { daily: 20, perCall: 10 });
    await w.make('1', { action: 'notes.write_note', input: { about: 'x' } });
    for (let i = 0; i < 3; i++) await w.happen('lead.created');
    expect(w.ran).toHaveLength(2);
    expect(w.runs().at(-1)).toMatchObject({ status: 'failed', code: 'credit_cap_reached' });
    await setCreditCap(w.db, 'notes.write_note', null);
    w.clock.advance(86_400_000);
    await w.happen('lead.created');
    expect(w.runs().at(-1)).toMatchObject({ status: 'failed', code: 'credit_cap_missing' });
    expect(w.ran).toHaveLength(2);
  });

  it('a run cut halfway is told, not repeated', async () => {
    const w = await world();
    await w.make('1', CREATE);
    await w.happen('lead.created', { name: 'x' }, {}, false);
    w.db.raw.exec(`UPDATE ${AUTOMATION_RUNS_TABLE} SET status = 'running', next_at = ${w.clock.now().getTime() + 600_000}`);
    await w.tick();
    expect(w.runs()).toMatchObject([{ status: 'running' }]);
    w.clock.advance(600_000);
    await w.tick();
    expect(w.runs()).toMatchObject([{ status: 'failed', code: 'interrupted' }]);
    expect(w.ran).toEqual([]);
  });
});

describe('whether a tick has something to do (asked without booting the app)', () => {
  it('a schedule whose hour came, a run in the queue or cut, one nobody answered; and nothing else', async () => {
    const w = await world({ plugins: [{ events: { emits: ['orders.paid'] } }] });
    const env = { DB: { prepare: (sql: string) => ({ bind: (...p: unknown[]) => ({ first: async () => w.db.raw.prepare(sql).get(...p) ?? null }) }) } };
    const due = (): Promise<boolean | null> => automationsDue(env, w.clock.now(), w.clock.now());
    expect(await due()).toBe(false); // no tables yet
    await w.make('1', { ...CREATE, trigger: { type: 'event', event: 'orders.paid' }, input: { body: 'x' } });
    const hourly = await w.make('1', { trigger: { type: 'schedule', every: 'hourly' }, action: 'notes.create_note', input: { body: 'h' } });
    await w.make('1', { trigger: { type: 'schedule', every: 'daily', hour: 12 }, action: 'notes.publish_note', input: { body: 'd' } });
    expect(await due()).toBe(false); // 10:20, the hour they were made in
    await w.app.events.emit('orders.paid', { id: 1 });
    expect(await due()).toBe(true);
    await w.tick();
    expect(await due()).toBe(false);
    w.clock.advance(3_600_000); // 11:20
    expect(await due()).toBe(true);
    await w.tick();
    expect(await due()).toBe(false);
    await w.api('1', 'POST', `/${hourly}/switch`, { enabled: false });
    w.clock.advance(3_600_000); // 12:20, the daily one
    expect(await due()).toBe(true);
    await w.tick();
    expect(await due()).toBe(false); // it waits for its person: nothing for the cron
    w.db.raw.exec(`UPDATE ${AUTOMATION_RUNS_TABLE} SET created_at = created_at - 8 * 86400000 WHERE status = 'waiting'`);
    expect(await due()).toBe(true);
    await w.tick();
    expect(await due()).toBe(false);
    expect(await automationsDue({ DB: {} }, w.clock.now(), w.clock.now())).toBeNull();
  });
});

describe('the queue', () => {
  it('a definition that changed or was turned off after being read writes nothing, and one run is taken once', async () => {
    const w = await world();
    const id = await w.make('1', CREATE);
    const store = automationStore(w.db);
    const read = (await store.find(id)) as Automation;
    const now = w.clock.now();
    await w.api('1', 'PUT', `/${id}`, { name: 'Two', trigger: { type: 'event', event: 'lead.created' }, ...CREATE });
    expect(await store.enqueue(read, 'e1', {}, [], 'queued', now)).toBeNull();
    const fresh = (await store.find(id)) as Automation;
    await store.turn(fresh, false, now);
    expect(await store.enqueue({ ...fresh, version: fresh.version + 1 }, 'e2', {}, [], 'queued', now)).toBeNull();
    expect(w.runs()).toEqual([]);
    await store.turn(fresh, true, now);
    const run = await store.enqueue((await store.find(id)) as Automation, 'e3', {}, [], 'queued', now);
    const taken = await Promise.all([store.claim(run ?? 0, 'queued', now), store.claim(run ?? 0, 'queued', now)]);
    expect(taken.filter((t) => t !== null)).toHaveLength(1);
  });

  it('an action that started to need its person while a run was queued waits for them', async () => {
    const w = await world();
    const id = await w.make('1', { action: 'notes.publish_note', input: { body: 'a' } });
    const store = automationStore(w.db);
    // As it was written when the action still ran alone.
    await store.enqueue((await store.find(id)) as Automation, 'e', { body: 'a' }, [], 'queued', w.clock.now());
    await w.tick();
    expect(w.ran).toEqual([]);
    expect(w.runs()).toMatchObject([{ status: 'waiting' }]);
  });

  it('no more automations than an app may have', async () => {
    const w = await world();
    await w.make('1', CREATE);
    w.db.raw.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${AUTOMATIONS_MAX - 1})
      INSERT INTO ${AUTOMATIONS_TABLE} (name, created_by, locale, enabled, version, fires_on, conditions, action, input, created_at) SELECT 'x', 1, 'es', 0, 1, 'hourly', '[]', 'notes.create_note', '{}', 0 FROM n`);
    const r = await w.api('1', 'POST', '', { name: 'x', trigger: { type: 'event', event: 'lead.created' }, ...CREATE });
    expect([r.status, r.body.message]).toEqual([409, 'The app already has all the automations it may have. Delete one first.']);
  });
});

describe('automationEvents', () => {
  it('what the models, the actions and the plugins already say, without secrets', async () => {
    const action = defineAction<HttpContext>('notes.pin_note', base('Pin', { risk: 'safe', undone_by: 'notes.pin_note', output: { id: 'integer', password: 'string|secret' }, events: 'note.pinned' }), { handle: () => ({}) });
    expect(
      automationEvents({
        models: { Lead: { fields: { name: 'string', api_token: 'string' }, contact: { email: 'mail' }, events: { store: 'lead.created', update: 'lead.updated' } }, Plain: { fields: {} } },
        actions: [action],
        plugins: [{ events: { emits: ['order.paid', 'note.pinned'] } }],
      }),
    ).toEqual([
      { event: 'lead.created', places: ['data.id', 'data.name', 'contact.email'] },
      { event: 'lead.updated', places: ['data.id', 'data.name', 'contact.email'] },
      { event: 'note.pinned', places: ['data.id'] },
      { event: 'order.paid', places: [] },
    ]);
  });
});

describe('the values', () => {
  const fired = { event: { type: 'a.b', id: 'e', at: 't' }, data: { n: 5, ok: false, none: null, deep: { x: [1] } }, contact: {} };
  it('a place alone keeps its type; inside a text it is text', () => {
    expect(fill({ a: '{{data.n}}', b: ' {{ data.ok }} ', c: 'n={{data.n}} {{data.deep.x}}{{data.nope}}', d: 7, e: '{{data.nope}}', f: null }, fired)).toEqual({ a: 5, b: false, c: 'n=5 [1]', d: 7, e: null, f: null });
  });
  it('comparisons', () => {
    const is = (field: string, op: 'eq' | 'neq' | 'gt' | 'lt' | 'contains', value: string | number | boolean | null): boolean => holds([{ field, op, value }], fired);
    expect([is('data.n', 'eq', '5'), is('data.n', 'eq', 5), is('data.none', 'eq', null), is('data.ok', 'eq', 'false'), is('data.n', 'lt', 6), is('data.n', 'neq', 4)]).toEqual([true, true, true, true, true, true]);
    expect([is('data.n', 'eq', 4), is('data.nope', 'eq', ''), is('data.none', 'lt', 1), is('data.n', 'gt', 'x'), is('data.n', 'contains', ''), is('data.n', 'neq', 5)]).toEqual([false, false, false, false, false, false]);
  });
});

describe('the list', () => {
  it('says what can be made, without secrets, and what waits first', async () => {
    const w = await world();
    await setCreditCap(w.db, '*', { daily: 20, perCall: 10 });
    const { data } = await w.api('1', 'GET', '');
    expect(data.actions.map((a: { id: string; asks: boolean }) => [a.id, a.asks])).toEqual([
      ['notes.create_note', false],
      ['notes.tag_note', false],
      ['notes.publish_note', true],
      ['notes.delete_note', true],
      ['notes.write_note', false],
      ['notes.hook_note', false],
      ['notes.admin_note', false],
    ]);
    expect(data.actions[0].fields).toEqual([
      { name: 'body', type: 'string', required: true },
      { name: 'kind', type: 'enum', required: false, values: ['plain', 'todo'] },
    ]);
    expect(data.actions[1].fields[0]).toEqual({ name: 'id', type: 'id', required: true });
    expect(JSON.stringify(data.actions)).not.toContain('pin');
    // What the actions declare, and what the app adds.
    expect(data.events).toEqual([{ event: 'note.created', places: ['data.id', 'data.body'] }, { event: 'note.tagged', places: ['data.id'] }, { event: 'lead.created', places: ['data.id', 'data.name'] }]);

    const waits = await w.make('1', { action: 'notes.publish_note', input: { body: 'a' } });
    await w.happen('lead.created');
    await w.api('1', 'DELETE', `/${await w.make('1', CREATE)}`);
    await w.make('1', CREATE);
    await w.happen('lead.created', { name: 'x' });
    const list = (await w.api('1', 'GET', '')).data;
    expect(list.automations).toHaveLength(2);
    expect(list.runs.map((r: { status: string }) => r.status)).toEqual(['waiting', 'waiting', 'done']);
    expect(list.runs[0]).toMatchObject({ automation_id: waits, mine: true, name: 'One' });
  });

  it('what ended is pruned by the daily cron after its time', async () => {
    const w = await world();
    await w.make('1', CREATE);
    await w.happen('lead.created', { name: 'x' });
    w.clock.advance(91 * 86_400_000);
    await w.tick();
    expect(w.runs()).toHaveLength(1);
    await w.tick(true);
    expect(w.runs()).toHaveLength(0);
  });
});
