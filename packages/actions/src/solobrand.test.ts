/** actions@1, door A (M10): every rule with the call that would break it. */
import { AppError, createApplication, type Logger } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import { FormRequest, type HttpContext } from '@solobrand/http';
import { platformProvider, platformToken, signEvent } from '@solobrand/platform';
import { ownerAccess, type OwnerAccessOwner, type OwnerAccessTeam } from '@solobrand/platform/owner-access';
import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ActionResult, RegisteredAction } from './contracts.js';
import { setCreditCap } from './credits.js';
import { ACTION_INVOCATIONS_TABLE } from './d1.js';
import { defineAction } from './define.js';
import { formRequestAction, requestRunnerOptions } from './http.js';
import { ACTIONS_DOOR_CALLS_TABLE, ACTIONS_DOOR_ENDPOINT, ACTIONS_DOOR_MAX_BODY, actorAmongOwners, solobrandActions, type SolobrandActionsOptions, type SolobrandOperationCall } from './solobrand.js';

// Test values only: nothing here has the shape of a real key.
const KEY = 'prueba-puerta-a-'.padEnd(40, 'x');
const OWNER_ACCESS_KEY = 'prueba-owner-access-'.padEnd(40, 'y');
const NOW = new Date('2026-12-21T12:00:00.000Z');
const T = Math.floor(NOW.getTime() / 1000);
const SECRET_INPUT = 'valor-secreto-de-prueba';

function memoryDb(): Database & { raw: BetterSqlite3.Database } {
  const raw = new BetterSqlite3(':memory:');
  return {
    raw,
    execute: async (sql: string, params: readonly unknown[] = []) => {
      const r = raw.prepare(sql).run(...params);
      return { changes: r.changes, lastRowId: Number(r.lastInsertRowid) };
    },
    first: async (sql: string, params: readonly unknown[] = []) => (raw.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null,
    select: async (sql: string, params: readonly unknown[] = []) => raw.prepare(sql).all(...params),
  } as unknown as Database & { raw: BetterSqlite3.Database };
}

const OWNERS: OwnerAccessOwner[] = [
  { id: 1, email: 'ana@example.test', name: 'Ana', active: true, titular: true, since: '2026-11-30T10:00:00.000Z' },
  { id: 7, email: 'hilde@example.test', name: 'Hilde', active: true, titular: false, since: '2026-12-01T09:30:00.000Z' },
  { id: 9, email: 'old@example.test', name: null, active: false, titular: false, since: '2026-11-30T11:00:00.000Z' },
];

const base = { label: { es: 'Acción', en: 'Action' } } as const;

interface World {
  ran: string[];
  seen: unknown[];
  plugins: Set<string>;
}

function actionsOf(world: World): RegisteredAction<HttpContext>[] {
  return [
    defineAction<HttpContext>('settings.show_settings', { ...base, kind: 'read', who: { user: true }, risk: 'safe', undone_by: 'nothing', output: { open: 'boolean' } }, {
      handle: (call) => {
        world.ran.push(`show:${call.context.user?.id ?? 'none'}`);
        return { open: true };
      },
    }),
    defineAction<HttpContext>('settings.update_settings', { ...base, input: { open: 'boolean', pin: 'string|max:40|nullable|secret' }, who: { permission: 'settings.manage' }, risk: 'review', undone_by: 'settings.update_settings' }, {
      handle: async (call, input) => {
        world.ran.push('update');
        world.seen.push({ input, body: await call.context.body(), user: call.context.user });
        return { open: input['open'] };
      },
    }),
    defineAction<HttpContext>('bookings.delete_booking', { ...base, input: { reason: 'string|max:80' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible' }, {
      preview: (_call, input) => ({ will_delete: true, reason: input['reason'] }),
      handle: () => {
        world.ran.push('delete');
        return { deleted: true };
      },
    }),
    defineAction<HttpContext>('notes.summarize_notes', { ...base, who: { user: true }, risk: 'safe', undone_by: 'nothing', kind: 'read', credits: 'metered', services: ['ai.summarize'] }, {
      handle: () => {
        world.ran.push('summarize');
        return { summary: 'ok' };
      },
    }),
    defineAction<HttpContext>('notes.export_notes', { ...base, who: { user: true }, risk: 'safe', undone_by: 'nothing', kind: 'read', surfaces: ['ui', 'mcp'] }, {
      handle: () => {
        world.ran.push('export');
        return {};
      },
    }),
    defineAction<HttpContext>('coupons.create_coupon', { ...base, who: { user: true }, risk: 'safe', undone_by: 'nothing', kind: 'read' }, { handle: () => ({}) }, { plugin: 'solobrand.store.coupons' }),
    defineAction<HttpContext>('settings.rotate_pin', { ...base, output: { pin: 'string|secret', webhook_token: 'string', open: 'boolean' }, who: { user: true }, risk: 'safe', undone_by: 'nothing', kind: 'read' }, {
      handle: () => ({ pin: SECRET_INPUT, webhook_token: SECRET_INPUT, open: true }),
    }),
    defineAction<HttpContext>('settings.break_settings', { ...base, who: { user: true }, risk: 'safe', undone_by: 'nothing', kind: 'read' }, {
      handle: () => {
        throw new Error(`internal detail ${SECRET_INPUT}`);
      },
    }),
  ];
}

function setup(opts: { env?: Record<string, unknown>; actor?: SolobrandActionsOptions['actor']; actions?: (w: World) => RegisteredAction<HttpContext>[]; runnerOptions?: SolobrandActionsOptions['runnerOptions']; operations?: SolobrandActionsOptions['operations'] } = {}) {
  const world: World = { ran: [], seen: [], plugins: new Set() };
  const logs: unknown[] = [];
  const record = (level: string) => (message: string, context?: Record<string, unknown>) => logs.push({ level, message, context: context === undefined ? null : { ...context, error: String(context['error'] ?? '') } });
  const logger: Logger = { debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error') };
  const clock = { at: NOW };
  const app = createApplication({ env: { SOLOBRAND_ACTIONS_KEY: KEY, SOLOBRAND_OWNER_ACCESS_KEY: OWNER_ACCESS_KEY, ...(opts.env ?? {}) }, clock: { now: () => clock.at }, logger });
  const db = memoryDb();
  app.instance(dbTokens.database, db);
  const actorCalls: unknown[] = [];
  const owners = actorAmongOwners<HttpContext>(async () => OWNERS);
  const door = solobrandActions({
    actions: (opts.actions ?? actionsOf)(world),
    ...(opts.operations !== undefined ? { operations: opts.operations } : {}),
    actor: async (ctx, actor) => {
      actorCalls.push(actor);
      return (opts.actor ?? owners)(ctx, actor);
    },
    runnerOptions: opts.runnerOptions ?? ((ctx) => ({
      ...requestRunnerOptions(ctx),
      // Ana manages settings; Hilde does not. The plugin is on only when the world says so.
      can: async (_p, permission, c) => permission === 'settings.manage' && c.user?.id === 1,
      active: async (decl) => decl.plugin === null || world.plugins.has(decl.plugin),
    })),
  });

  const request = async (body: string | Uint8Array, headers: Record<string, string | null> = {}, init: { stream?: boolean } = {}): Promise<Response> => {
    const signature = headers['X-SoloBrand-Signature'] === undefined ? await signEvent(KEY, T, typeof body === 'string' ? body : '') : headers['X-SoloBrand-Signature'];
    const h = new Headers({ 'Content-Type': 'application/json' });
    if (signature !== null) h.set('X-SoloBrand-Signature', signature);
    for (const [k, v] of Object.entries(headers)) if (k !== 'X-SoloBrand-Signature' && v !== null) h.set(k, v);
    const url = new URL(`https://app.example.test${ACTIONS_DOOR_ENDPOINT}`);
    const payload = init.stream
      ? new ReadableStream<Uint8Array>({
          start(c) {
            const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
            for (let i = 0; i < bytes.length; i += 4096) c.enqueue(bytes.slice(i, i + 4096));
            c.close();
          },
        })
      : body;
    const req = new Request(url, { method: 'POST', body: payload, headers: h, ...(init.stream ? { duplex: 'half' } : {}) } as RequestInit);
    const ctx: HttpContext = {
      request: req,
      url,
      method: 'POST',
      params: {},
      query: url.searchParams,
      app,
      container: app,
      execution: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
      user: null,
      locals: new Map(),
      body: async () => ({ from: 'the caller' }),
      ip: null,
    };
    return door.handle(ctx);
  };

  let seq = 0;
  const nextId = (): string => `01JDXQ7Z8R6K3M2N4P5Q6R${String(++seq).padStart(4, '0')}`;
  const op = async (fields: Record<string, unknown>): Promise<{ status: number; body: { v?: number; id?: string; hash?: string; actions?: { id: string }[]; result?: ActionResult; error?: { code: string; errors?: Record<string, string> } } }> => {
    const res = await request(JSON.stringify({ v: 1, id: nextId(), ...fields }));
    return { status: res.status, body: (await res.json()) as never };
  };
  const ana = { email: 'Ana@Example.test', role: 'owner' };
  const hilde = { email: 'hilde@example.test', role: 'admin' };
  const run = (action: string, input: unknown, extra: Record<string, unknown> = {}) => op({ op: 'actions.run', action, input, actor: ana, ...extra });
  const audit = () => db.raw.prepare(`SELECT * FROM ${ACTION_INVOCATIONS_TABLE} ORDER BY id`).all() as Record<string, unknown>[];

  return { door, world, logs, clock, db, app, request, op, run, ana, hilde, audit, actorCalls, nextId };
}

describe('door A: the key', () => {
  it('without its own key of 32+ characters the door is closed and the capability says so', async () => {
    const EVENTS_KEY = 'prueba-eventos-'.padEnd(40, 'e');
    for (const env of [
      { SOLOBRAND_ACTIONS_KEY: undefined },
      { SOLOBRAND_ACTIONS_KEY: 'corta' },
      { SOLOBRAND_ACTIONS_KEY: OWNER_ACCESS_KEY },
      // The key the app signs its OUTGOING events with, in this same format (SB·6b).
      { SOLOBRAND_ACTIONS_KEY: EVENTS_KEY, SOLOBRAND_EVENTS_KEY: EVENTS_KEY },
      { SOLOBRAND_ACTIONS_KEY: EVENTS_KEY, SOLOBRAND_SOMETHING_ELSE_KEY: EVENTS_KEY },
    ]) {
      const s = setup({ env });
      const res = await s.request(JSON.stringify({ v: 1, id: s.nextId(), op: 'actions.list' }));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: { code: 'actions.not_configured' } });
      expect(s.door.capability({ app: s.app })).toEqual({ version: 1, endpoint: ACTIONS_DOOR_ENDPOINT, configured: false, call_header: true });
    }
    const s = setup();
    expect(s.door.configured({ app: s.app })).toBe(true);
  });

  it('a body the app signed with its events key never passes, even signed in the same format', async () => {
    const s = setup({ env: { SOLOBRAND_EVENTS_KEY: 'prueba-eventos-'.padEnd(40, 'e') } });
    const body = JSON.stringify({ v: 1, id: s.nextId(), op: 'actions.list' });
    const res = await s.request(body, { 'X-SoloBrand-Signature': await signEvent('prueba-eventos-'.padEnd(40, 'e'), T, body) });
    expect(res.status).toBe(401);
  });

  it('the owner-access key never opens it (and the other way round): one leaked key opens one door', async () => {
    const s = setup();
    const body = JSON.stringify({ v: 1, id: s.nextId(), op: 'actions.list' });
    const res = await s.request(body, { 'X-SoloBrand-Signature': await signEvent(OWNER_ACCESS_KEY, T, body) });
    expect(res.status).toBe(401);
  });

  it('shows in /.well-known/solobrand.json next to owner-access, which it cannot replace', async () => {
    const s = setup();
    const team = { listOwners: async () => OWNERS } as unknown as OwnerAccessTeam;
    const oa = ownerAccess(team, { capabilities: (ctx) => ({ actions: s.door.capability(ctx), 'owner-access': { hijacked: true } }) });
    const manifest = (await oa.manifest({ app: s.app, request: new Request('https://app.example.test/.well-known/solobrand.json'), container: s.app }).json()) as { capabilities: Record<string, unknown> };
    expect(manifest.capabilities['actions']).toEqual({ version: 1, endpoint: '/api/solobrand/actions', configured: true, call_header: true });
    expect(manifest.capabilities['owner-access']).toMatchObject({ version: 1, configured: true });
    expect(JSON.stringify(manifest)).not.toContain(KEY);
  });
});

describe('door A: the signature, the body and the one-use id', () => {
  it('refuses a missing, wrong, stale or moved signature before reading anything', async () => {
    const s = setup();
    const body = JSON.stringify({ v: 1, id: s.nextId(), op: 'actions.run', action: 'settings.show_settings', actor: s.ana });
    const cases: (string | null)[] = [
      null,
      'garbage',
      await signEvent('otra-llave-de-prueba-'.padEnd(40, 'z'), T, body),
      await signEvent(KEY, T - 301, body),
      await signEvent(KEY, T + 301, body),
      await signEvent(KEY, T, `${body} `),
    ];
    for (const signature of cases) {
      const res = await s.request(body, { 'X-SoloBrand-Signature': signature });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: { code: 'actions.bad_signature' } });
    }
    expect(s.actorCalls).toEqual([]);
    expect(s.world.ran).toEqual([]);
    // Within the window it passes.
    expect((await s.request(body, { 'X-SoloBrand-Signature': await signEvent(KEY, T - 299, body) })).status).toBe(200);
  });

  it('reads at most 64 KiB: a declared or streamed larger body is refused, never read whole', async () => {
    const s = setup();
    const big = JSON.stringify({ v: 1, id: s.nextId(), op: 'actions.list', pad: 'x'.repeat(ACTIONS_DOOR_MAX_BODY) });
    const declared = await s.request(big, { 'Content-Length': String(big.length) });
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual({ error: { code: 'actions.too_large' } });
    const streamed = await s.request(big, {}, { stream: true });
    expect(streamed.status).toBe(413);
  });

  it('a body that is not UTF-8 is refused as unsigned, even signed over its lossy reading', async () => {
    const s = setup();
    const bytes = new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]);
    const lossy = new TextDecoder().decode(bytes);
    const res = await s.request(bytes, { 'X-SoloBrand-Signature': await signEvent(KEY, T, lossy) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: 'actions.bad_signature' } });
  });

  it('checks the version, the id, the shape and the op', async () => {
    const s = setup();
    expect(await s.op({ v: 2, op: 'actions.list' })).toMatchObject({ status: 409, body: { error: { code: 'actions.version' } } });
    const bad = await s.request(JSON.stringify({ v: 1, id: 'corto', op: 'actions.list' }));
    expect(bad.status).toBe(422);
    expect(await bad.json()).toEqual({ error: { code: 'actions.invalid', errors: { id: 'invalid' } } });
    const arr = await s.request(JSON.stringify([1]));
    expect(await arr.json()).toEqual({ error: { code: 'actions.invalid', errors: { body: 'not_an_object' } } });
    const notJson = await s.request('{nope');
    expect(await notJson.json()).toEqual({ error: { code: 'actions.invalid', errors: { body: 'not_json' } } });
    expect(await s.op({ op: 'actions.delete' })).toMatchObject({ status: 404, body: { error: { code: 'actions.unknown_op' } } });
    expect(await s.op({ op: 'actions.list', locale: 'fr' })).toMatchObject({ status: 422, body: { error: { errors: { locale: 'invalid' } } } });
  });

  it('runs each id once: a replay inside the window is refused before it runs again', async () => {
    const s = setup();
    const body = JSON.stringify({ v: 1, id: '01JDXQ7Z8R6K3M2N4P5Q6R7S8T', op: 'actions.run', action: 'settings.show_settings', actor: s.ana });
    expect((await s.request(body)).status).toBe(200);
    const again = await s.request(body);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: { code: 'actions.replayed' } });
    expect(s.world.ran).toEqual(['show:1']);
    expect(s.db.raw.prepare(`SELECT COUNT(*) AS n FROM ${ACTIONS_DOOR_CALLS_TABLE}`).get()).toEqual({ n: 1 });
  });

  it('answers no-store JSON, the call id and the A1 envelope', async () => {
    const s = setup();
    const res = await s.request(JSON.stringify({ v: 1, id: '01JDXQ7Z8R6K3M2N4P5Q6R7S9Z', op: 'actions.run', action: 'settings.show_settings', actor: s.ana }));
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ v: 1, id: '01JDXQ7Z8R6K3M2N4P5Q6R7S9Z', result: { ok: true, status: 200, data: { open: true } } });
  });
});

describe('door A: actions.list', () => {
  it('without an actor: the catalog of what is reachable from SoloBrand and on, as declarations', async () => {
    const s = setup();
    const { body } = await s.op({ op: 'actions.list' });
    const actions = body.actions ?? [];
    expect(body).toMatchObject({ v: 1, hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(actions.map((a) => a.id)).toEqual(['settings.show_settings', 'settings.update_settings', 'bookings.delete_booking', 'notes.summarize_notes', 'settings.rotate_pin', 'settings.break_settings']);
    expect(actions[2]).toMatchObject({ id: 'bookings.delete_booking', risk: 'confirm', undone_by: 'irreversible', kind: 'change', input: { reason: 'string|max:80' }, label: { es: 'Acción', en: 'Action' } });
    expect(Object.keys(actions[0] ?? {})).not.toContain('handler');
    // A plugin switched on brings its actions.
    s.world.plugins.add('solobrand.store.coupons');
    const on = (await s.op({ op: 'actions.list' })).body;
    expect(on.actions?.map((a) => a.id)).toContain('coupons.create_coupon');
    // The hash moves only when the catalog does.
    expect(on.hash).not.toBe(body.hash);
    s.world.plugins.clear();
    expect((await s.op({ op: 'actions.list' })).body.hash).toBe(body.hash);
    expect(s.actorCalls).toEqual([]);
  });

  it("with an actor: only what that owner may run through SoloBrand (permissions, caps)", async () => {
    const s = setup();
    const ids = async (actor: unknown) => ((await s.op({ op: 'actions.list', actor })).body.actions ?? []).map((a) => a.id);
    expect(await ids(s.ana)).toEqual(['settings.show_settings', 'settings.update_settings', 'bookings.delete_booking', 'settings.rotate_pin', 'settings.break_settings']);
    // Hilde is an owner without settings.manage; the metered action has no cap, so nobody sees it.
    expect(await ids(s.hilde)).toEqual(['settings.show_settings', 'bookings.delete_booking', 'settings.rotate_pin', 'settings.break_settings']);
    await setCreditCap(s.db, 'notes.summarize_notes', { daily: 2, perCall: 1 }, NOW);
    expect(await ids(s.hilde)).toContain('notes.summarize_notes');
  });

  it("someone who is not the app's active owner gets forbidden, and a malformed actor 422", async () => {
    const s = setup();
    for (const actor of [{ email: 'old@example.test', role: 'owner' }, { email: 'nobody@example.test', role: 'owner' }]) {
      const { body } = await s.op({ op: 'actions.list', actor });
      expect(body.result).toMatchObject({ ok: false, status: 403, error: { code: 'forbidden' } });
      expect(body.actions).toBeUndefined();
    }
    expect(await s.op({ op: 'actions.list', actor: { email: 'no-es-correo', role: 'owner' } })).toMatchObject({ status: 422, body: { error: { errors: { actor: 'email_invalid' } } } });
  });
});

describe('door A: plugins fail closed', () => {
  it('without the plugin gate bound, a plugin action is neither listed nor run (the runner’s rule)', async () => {
    const s = setup({ runnerOptions: requestRunnerOptions });
    s.world.plugins.add('solobrand.store.coupons'); // ignored: nobody bound actionActiveToken
    const { body } = await s.op({ op: 'actions.list' });
    expect(body.actions?.map((a) => a.id)).not.toContain('coupons.create_coupon');
    expect(body.actions?.map((a) => a.id)).toContain('settings.show_settings');
    expect((await s.run('coupons.create_coupon', {})).body.result?.error?.code).toBe('unknown_action');
  });
});

describe('door A: actions.run', () => {
  it("runs as the app's owner via SoloBrand: the context's user is the owner and never the signed body", async () => {
    const s = setup();
    const { status, body } = await s.run('settings.update_settings', { open: false, pin: SECRET_INPUT });
    expect(status).toBe(200);
    expect(body.result).toEqual({ ok: true, status: 200, data: { open: false } });
    expect(s.world.seen[0]).toMatchObject({ body: {}, user: { id: 1, email: 'ana@example.test', via: 'session', scopes: '*' } });
  });

  it('audits with via solobrand, the actor and the call id, the input redacted', async () => {
    const s = setup();
    await s.run('settings.update_settings', { open: true, pin: SECRET_INPUT });
    const [row] = s.audit();
    expect(row).toMatchObject({ action: 'settings.update_settings', principal: 'user:1|solobrand:ana@example.test', surface: 'solobrand', code: 'ok', status: 200 });
    expect(JSON.parse(String(row?.['via']))).toEqual({ kind: 'solobrand', actor: { email: 'ana@example.test', role: 'owner' }, call: expect.stringMatching(/^01JDXQ/) });
    expect(JSON.stringify(row)).not.toContain(SECRET_INPUT);
  });

  it("an actor who is not the app's: forbidden, nothing runs, and the app keeps that it was asked", async () => {
    const s = setup();
    const { body } = await s.op({ op: 'actions.run', action: 'settings.update_settings', input: { open: true, pin: SECRET_INPUT }, actor: { email: 'old@example.test', role: 'owner' } });
    expect(body.result).toMatchObject({ ok: false, status: 403, error: { code: 'forbidden' } });
    expect(s.world.ran).toEqual([]);
    const [row] = s.audit();
    expect(row).toMatchObject({ action: 'settings.update_settings', principal: 'guest|solobrand:old@example.test', code: 'forbidden', status: 403 });
    expect(JSON.stringify(row)).not.toContain(SECRET_INPUT);
  });

  it('an actor() that answers someone else is refused (never trust the callback to impersonate)', async () => {
    const s = setup({ actor: async () => ({ id: 1, email: 'ana@example.test' }) });
    const { body } = await s.run('settings.show_settings', {}, { actor: s.hilde });
    expect(body.result?.error?.code).toBe('forbidden');
    expect(s.world.ran).toEqual([]);
    const sloppy: unknown[] = [{ id: 0, email: 'ana@example.test' }, { id: '1', email: 'ana@example.test' }, undefined, 'ana@example.test', 1];
    for (const answer of sloppy) {
      const bad = setup({ actor: async () => answer as never });
      expect((await bad.run('settings.show_settings', {})).body.result?.error?.code).toBe('forbidden');
      expect(bad.world.ran).toEqual([]);
    }
  });

  it('the permission is the owner’s: an owner without it is forbidden', async () => {
    const s = setup();
    expect((await s.run('settings.update_settings', { open: true }, { actor: s.hilde })).body.result?.error?.code).toBe('forbidden');
    expect(s.world.ran).toEqual([]);
  });

  it('an action that is not reachable from SoloBrand, or off, looks unknown', async () => {
    const s = setup();
    expect((await s.run('notes.export_notes', {})).body.result?.error?.code).toBe('unknown_action');
    expect((await s.run('coupons.create_coupon', {})).body.result?.error?.code).toBe('unknown_action');
    expect((await s.run('nothing.here_at_all', {})).body.result?.error?.code).toBe('unknown_action');
    expect(s.world.ran).toEqual([]);
  });

  it('validates the call itself (422, nothing runs)', async () => {
    const s = setup();
    expect(await s.op({ op: 'actions.run', action: 'Not An Id', actor: s.ana })).toMatchObject({ status: 422, body: { error: { errors: { action: 'invalid' } } } });
    expect(await s.op({ op: 'actions.run', action: 'settings.show_settings', input: [1], actor: s.ana })).toMatchObject({ status: 422, body: { error: { errors: { input: 'not_an_object' } } } });
    expect(await s.op({ op: 'actions.run', action: 'settings.show_settings' })).toMatchObject({ status: 422, body: { error: { errors: { actor: 'invalid' } } } });
    expect(await s.op({ op: 'actions.run', action: 'settings.show_settings', actor: { email: 'ana@example.test', role: 'Owner!' } })).toMatchObject({ status: 422, body: { error: { errors: { actor: 'role_invalid' } } } });
    expect(await s.op({ op: 'actions.run', action: 'settings.show_settings', actor: s.ana, confirm: 'yes', idempotency_key: 7 })).toMatchObject({
      status: 422,
      body: { error: { errors: { confirm: 'invalid', idempotency_key: 'invalid' } } },
    });
    expect(s.world.ran).toEqual([]);
    expect(s.actorCalls).toEqual([]);
  });

  it('invalid input is the runner’s invalid_input, in the call’s locale', async () => {
    const s = setup();
    const { body } = await s.run('settings.update_settings', { open: 'quizá' }, { locale: 'en' });
    expect(body.result).toMatchObject({ ok: false, status: 422, error: { code: 'invalid_input', fields: { open: [expect.any(String)] } } });
    expect(body.result?.error?.message).toBe('The data sent is not valid.');
  });

  it('confirm is two steps, bound to the actor and the input, single use', async () => {
    const s = setup();
    const first = (await s.run('bookings.delete_booking', { reason: 'duplicada' })).body.result;
    expect(first).toMatchObject({ ok: false, status: 409, error: { code: 'needs_confirmation' }, preview: { will_delete: true, reason: 'duplicada' } });
    expect(s.world.ran).toEqual([]);
    const cid = first?.confirmation_id;
    expect(cid).toMatch(/^cf_/);

    // Another owner cannot use Ana's yes (it is spent by the try), nor can other input.
    expect((await s.run('bookings.delete_booking', { reason: 'duplicada' }, { actor: s.hilde, confirm: true, confirmation_id: cid })).body.result?.error?.code).toBe('confirmation_invalid');
    const second = (await s.run('bookings.delete_booking', { reason: 'duplicada' })).body.result?.confirmation_id;
    expect((await s.run('bookings.delete_booking', { reason: 'otra' }, { confirm: true, confirmation_id: second })).body.result?.error?.code).toBe('confirmation_invalid');
    // Confirm without an id never runs.
    expect((await s.run('bookings.delete_booking', { reason: 'duplicada' }, { confirm: true })).body.result?.error?.code).toBe('confirmation_invalid');

    const third = (await s.run('bookings.delete_booking', { reason: 'duplicada' })).body.result?.confirmation_id;
    expect((await s.run('bookings.delete_booking', { reason: 'duplicada' }, { confirm: true, confirmation_id: third })).body.result).toEqual({ ok: true, status: 200, data: { deleted: true } });
    expect((await s.run('bookings.delete_booking', { reason: 'duplicada' }, { confirm: true, confirmation_id: third })).body.result?.error?.code).toBe('confirmation_invalid');
    expect(s.world.ran).toEqual(['delete']);
  });

  it('a secret output never leaves through door A: it ends in a model (SB·6)', async () => {
    const s = setup();
    const { body } = await s.run('settings.rotate_pin', {});
    expect(body.result).toEqual({ ok: true, status: 200, data: { pin: '[REDACTED]', webhook_token: '[REDACTED]', open: true } });
    expect(JSON.stringify(body)).not.toContain(SECRET_INPUT);
  });

  it('a preview changes nothing', async () => {
    const s = setup();
    const { body } = await s.run('bookings.delete_booking', { reason: 'x' }, { preview: true });
    expect(body.result).toEqual({ ok: true, status: 200, preview: { will_delete: true, reason: 'x' } });
    expect(s.world.ran).toEqual([]);
  });

  it('idempotency: a retry with a new call id and the same key answers what it answered, running once', async () => {
    const s = setup();
    const a = (await s.run('settings.update_settings', { open: true }, { idempotency_key: 'sb-retry-0001' })).body.result;
    const b = (await s.run('settings.update_settings', { open: true }, { idempotency_key: 'sb-retry-0001' })).body.result;
    expect(a).toEqual({ ok: true, status: 200, data: { open: true } });
    expect(b).toEqual({ ...a, replayed: true });
    expect((await s.run('settings.update_settings', { open: false }, { idempotency_key: 'sb-retry-0001' })).body.result?.error?.code).toBe('idempotency_conflict');
    expect(s.world.ran).toEqual(['update']);
  });

  it('credits: no cap, it does not run; the cap per person and day holds', async () => {
    const s = setup();
    expect((await s.run('notes.summarize_notes', {})).body.result?.error?.code).toBe('credit_cap_missing');
    await setCreditCap(s.db, 'notes.summarize_notes', { daily: 1, perCall: 1 }, NOW);
    expect((await s.run('notes.summarize_notes', {})).body.result?.ok).toBe(true);
    expect((await s.run('notes.summarize_notes', {})).body.result?.error?.code).toBe('credit_cap_reached');
    // Another person of the workspace has their own day.
    expect((await s.run('notes.summarize_notes', {}, { actor: s.hilde })).body.result?.ok).toBe(true);
    expect(s.world.ran).toEqual(['summarize', 'summarize']);
  });

  it('what the action threw never leaves: failed, and nothing secret reaches the logs', async () => {
    const s = setup();
    const { body } = await s.run('settings.break_settings', {});
    expect(body.result).toMatchObject({ ok: false, status: 500, error: { code: 'failed' } });
    expect(JSON.stringify(body)).not.toContain(SECRET_INPUT);
  });

  it('nothing the door handles reaches the logs: not the key, the signature, the actor or the input', async () => {
    const s = setup();
    const body = JSON.stringify({ v: 1, id: s.nextId(), op: 'actions.run', action: 'settings.update_settings', input: { open: true, pin: SECRET_INPUT }, actor: s.ana });
    const signature = await signEvent(KEY, T, body);
    await s.request(body, { 'X-SoloBrand-Signature': signature });
    await s.request(body, { 'X-SoloBrand-Signature': signature }); // replayed
    await s.request(body, { 'X-SoloBrand-Signature': await signEvent(KEY, T - 999, body) }); // stale
    await s.run('settings.update_settings', { open: 'no', pin: SECRET_INPUT }); // invalid
    await s.op({ op: 'actions.run', action: 'settings.update_settings', input: { pin: SECRET_INPUT }, actor: { email: 'old@example.test', role: 'owner' } });
    const logged = JSON.stringify(s.logs);
    for (const leak of [KEY, signature.slice(-64), SECRET_INPUT, 'ana@example.test', 'old@example.test']) expect(logged).not.toContain(leak);
  });
});

describe('door A: the generated CRUD runs with the owner’s policy', () => {
  class ShowNote extends FormRequest {
    override authorize(ctx: HttpContext): boolean {
      // The generated policy: the row is the user's. Row 5 is Ana's; row 6 is someone else's.
      if (ctx.user === null) return false;
      if (ctx.params['id'] === '5' && ctx.user.id === 1) return true;
      throw new AppError('not_found', 'errors.not_found');
    }
    override handle(ctx: HttpContext): unknown {
      return { id: Number(ctx.params['id']), by: ctx.user?.id };
    }
  }
  const crud = () => [formRequestAction('notes.show_note', { label: { es: 'Ver nota', en: 'View note' }, kind: 'read', record: 'Note', who: { owner: true }, risk: 'safe', undone_by: 'nothing' }, ShowNote, { method: 'GET', record: true })];

  it("Ana's row is hers; someone else's row is a 404 exactly like a missing one", async () => {
    const s = setup({ actions: crud });
    expect((await s.run('notes.show_note', { id: 5 })).body.result).toEqual({ ok: true, status: 200, data: { id: 5, by: 1 } });
    expect((await s.run('notes.show_note', { id: 6 })).body.result).toMatchObject({ ok: false, status: 404, error: { code: 'not_found' } });
    expect((await s.run('notes.show_note', { id: 5 }, { actor: s.hilde })).body.result).toMatchObject({ ok: false, status: 404, error: { code: 'not_found' } });
  });
});

describe('door A: signed operations (mcp.settings.* and the like)', () => {
  const seen: SolobrandOperationCall[] = [];
  const operations: SolobrandActionsOptions['operations'] = {
    'mcp.settings.get': async (call) => {
      seen.push(call);
      return { ok: true, status: 200, data: { enabled: { team: false }, owner: call.user.id, declared: call.declarations.length, api_token: SECRET_INPUT } };
    },
    'mcp.settings.set': async (call) => {
      if (typeof call.input['enabled'] !== 'object') return { ok: false, status: 422, error: { code: 'invalid_input', message: 'x', fields: { enabled: ['x'] } } };
      return { ok: true, status: 200, data: { enabled: call.input['enabled'] } };
    },
    'mcp.settings.break': async () => {
      throw new Error(`internal ${SECRET_INPUT}`);
    },
    'mcp.settings.shape': async () => 'not an envelope' as never,
  };

  it('runs as the active owner, with the call verified; secret-looking keys never leave; audited', async () => {
    seen.length = 0;
    const s = setup({ operations });
    const { status, body } = await s.op({ op: 'mcp.settings.get', actor: s.ana, extra: 1, locale: 'en' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ v: 1, result: { ok: true, status: 200, data: { enabled: { team: false }, owner: 1, declared: 8, api_token: '[REDACTED]' } } });
    expect(seen[0]).toMatchObject({ input: { extra: 1 }, actor: { email: 'ana@example.test', role: 'owner' }, user: { id: 1 }, locale: 'en', principal: { kind: 'user', id: 1, via: { kind: 'solobrand', call: body.id } } });
    expect(Object.keys(seen[0]?.input ?? {})).toEqual(['extra']);
    expect(Object.isFrozen(seen[0]?.input)).toBe(true);
    expect(await seen[0]?.context.body()).toEqual({});
    const [row] = s.audit();
    expect(row).toMatchObject({ action: 'mcp.settings.get', principal: 'user:1|solobrand:ana@example.test', surface: 'solobrand', code: 'ok', status: 200 });
    expect(JSON.stringify(row)).not.toContain(SECRET_INPUT);
  });

  it("someone who is not the app's owner: forbidden, the operation never runs, the refusal is audited", async () => {
    seen.length = 0;
    const s = setup({ operations });
    const { body } = await s.op({ op: 'mcp.settings.set', actor: { email: 'old@example.test', role: 'owner' }, enabled: { team: true } });
    expect(body.result).toMatchObject({ ok: false, status: 403, error: { code: 'forbidden' } });
    expect(s.audit()[0]).toMatchObject({ action: 'mcp.settings.set', principal: 'guest|solobrand:old@example.test', code: 'forbidden' });
    expect((await s.op({ op: 'mcp.settings.get' })).body.error).toEqual({ code: 'actions.invalid', errors: { actor: 'invalid' } });
    expect(seen).toEqual([]);
  });

  it('its own refusals pass through and are audited with their code', async () => {
    const s = setup({ operations });
    const { body } = await s.op({ op: 'mcp.settings.set', actor: s.ana, enabled: 'yes' });
    expect(body.result).toMatchObject({ ok: false, status: 422, error: { code: 'invalid_input' } });
    expect(s.audit()[0]).toMatchObject({ action: 'mcp.settings.set', code: 'invalid_input', status: 422 });
  });

  it('what it throws, or an answer outside the envelope, is failed and never leaves', async () => {
    const s = setup({ operations });
    for (const op of ['mcp.settings.break', 'mcp.settings.shape']) {
      const { body } = await s.op({ op, actor: s.ana });
      expect(body.result).toMatchObject({ ok: false, status: 500, error: { code: 'failed' } });
      expect(JSON.stringify(body)).not.toContain(SECRET_INPUT);
    }
    expect(JSON.stringify(s.logs)).not.toContain('ana@example.test');
  });

  it('is signed and one-use like everything else: a replay or a bad signature never reaches it', async () => {
    seen.length = 0;
    const s = setup({ operations });
    const body = JSON.stringify({ v: 1, id: '01JDXQ7Z8R6K3M2N4P5Q6ROP01', op: 'mcp.settings.get', actor: s.ana });
    expect((await s.request(body)).status).toBe(200);
    expect((await s.request(body)).status).toBe(409);
    expect((await s.request(body.replace('OP01', 'OP02'), { 'X-SoloBrand-Signature': await signEvent(KEY, T, body) })).status).toBe(401);
    expect(seen).toHaveLength(1);
  });

  it('an operation not registered is unknown; nothing inherited from Object is one', async () => {
    const s = setup({ operations });
    for (const op of ['mcp.settings.delete', 'constructor', 'toString', '__proto__']) expect((await s.op({ op, actor: s.ana })).body.error?.code).toBe('actions.unknown_op');
    expect((await setup().op({ op: 'mcp.settings.get', actor: s.ana })).body.error?.code).toBe('actions.unknown_op');
  });

  it('refuses at boot a name that is not a.b(.c) or that takes the door’s own actions.*', () => {
    const op = async (): Promise<ActionResult> => ({ ok: true, status: 200 });
    for (const name of ['actions.list', 'actions.other', 'mcp', 'MCP.settings', 'a.b.c.d', 'mcp settings.get']) {
      expect(() => solobrandActions({ actions: [], actor: async () => null, operations: { [name]: op } })).toThrow(/signed operation name/);
    }
    expect(() => solobrandActions({ actions: [], actor: async () => null, operations: { 'mcp.settings.get': 'nope' as never } })).toThrow(/not a function/);
  });
});

describe('actorAmongOwners', () => {
  it('is the ACTIVE owner with that e-mail, whatever its case; nobody else', async () => {
    const find = actorAmongOwners(async () => OWNERS);
    expect(await find(null, { email: 'hilde@example.test', role: 'owner' })).toEqual({ id: 7, email: 'hilde@example.test' });
    expect(await find(null, { email: 'ANA@example.test', role: 'admin' })).toEqual({ id: 1, email: 'ana@example.test' });
    expect(await find(null, { email: 'old@example.test', role: 'owner' })).toBeNull();
    expect(await find(null, { email: 'x@example.test', role: 'owner' })).toBeNull();
  });
});

describe('door A: what an action spends is its signed call\'s (X-SoloBrand-Call, P26-22-P4b)', () => {
  it('every services.call inside actions.run carries the call id (preview too); outside a call, never', async () => {
    const sent: (string | null)[] = [];
    const ask = defineAction<HttpContext>('notes.ask_notes', { ...base, who: { user: true }, risk: 'review', undone_by: 'nothing', kind: 'read' }, {
      preview: async (call) => {
        await call.context.container.make(platformToken).services.call('ai.text', { q: 'preview' });
        return { would: 'ask' };
      },
      handle: async (call) => {
        await call.context.container.make(platformToken).services.call('ai.text', { q: 'run' });
        return { asked: true };
      },
    });
    const s = setup({ env: { SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/', SOLOBRAND_APP_TOKEN: 'app-token-for-tests' }, actions: () => [ask] });
    s.app.register(platformProvider({ fetch: (async (_u: RequestInfo | URL, init: RequestInit = {}) => (sent.push(new Headers(init.headers).get('X-SoloBrand-Call')), Response.json({ data: { text: 'ok' } }))) as typeof fetch }));
    await s.app.boot();
    // Before any call, the app's own services.call carries nothing.
    await s.app.make(platformToken).services.call('ai.text', {});
    expect(sent).toEqual([null]);
    const id = s.nextId();
    const res = await s.request(JSON.stringify({ v: 1, id, op: 'actions.run', action: 'notes.ask_notes', input: {}, actor: s.ana }));
    expect(((await res.json()) as { result: ActionResult }).result).toMatchObject({ ok: true });
    expect(sent.at(-1)).toBe(id);
    const previewId = s.nextId();
    await s.request(JSON.stringify({ v: 1, id: previewId, op: 'actions.run', action: 'notes.ask_notes', input: {}, actor: s.ana, preview: true }));
    expect(sent.at(-1)).toBe(previewId);
    // The capability tells SoloBrand it can count on the header.
    expect(s.door.capability({ app: s.app })).toMatchObject({ call_header: true });
  });

  it('a plugin cannot drop or change it: its own caller, an input naming it, travel beside it (7.31, SB·6)', async () => {
    const seen: { call: string | null; caller: string | null }[] = [];
    const plugin = defineAction<HttpContext>('notes.plugin_ask', { ...base, who: { user: true }, risk: 'safe', undone_by: 'nothing', kind: 'read' }, {
      handle: async (call) => {
        // services.call takes no headers: its only options are caller and idempotencyKey.
        await call.context.container.make(platformToken).services.call('ai.text', { 'X-SoloBrand-Call': 'forged-0000000000' }, { caller: 'plugin:acme.notes' });
        return { ok: true };
      },
    });
    const s = setup({ env: { SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/', SOLOBRAND_APP_TOKEN: 'app-token-for-tests' }, actions: () => [plugin] });
    s.app.register(platformProvider({ fetch: (async (_u: RequestInfo | URL, init: RequestInit = {}) => {
      const h = new Headers(init.headers);
      seen.push({ call: h.get('X-SoloBrand-Call'), caller: h.get('X-SoloBrand-Caller') });
      return Response.json({ data: {} });
    }) as typeof fetch }));
    await s.app.boot();
    const id = s.nextId();
    await s.request(JSON.stringify({ v: 1, id, op: 'actions.run', action: 'notes.plugin_ask', input: {}, actor: s.ana }));
    expect(seen).toEqual([{ call: id, caller: 'plugin:acme.notes' }]);
  });
});

