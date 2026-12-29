import { AppError } from '@solobrand/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ActionDeclaration,
  ActionAuditEntry,
  ActionPrincipal,
  ActionSpec,
  ConfirmationBinding,
  ConfirmationStore,
  CreditGate,
  IdempotencyEntry,
  IdempotencyStore,
  RegisteredAction,
} from './contracts.js';
import { defineAction } from './define.js';
import { createActionRunner, principalKey } from './runner.js';

// ── A tiny app: bookings owned by users ─────────────────────────────────

interface Booking {
  id: number;
  user_id: number;
  status: 'pending' | 'confirmed' | 'cancelled';
  note: string | null;
  internal_code: string;
}

interface Ctx {
  readonly plugins: Set<string>;
}

let rows: Booking[];
let handled: string[];

const base = { label: { es: 'x', en: 'x' } } as const;

function actions(): RegisteredAction<Ctx>[] {
  const own = (call: { principal: ActionPrincipal }, id: string | number): Booking | null => rows.find((r) => r.id === Number(id) && r.user_id === call.principal.id) ?? null;
  return [
    defineAction<Ctx>('bookings.list_bookings', { ...base, route: 'GET /api/bookings', who: { scope: 'bookings:read' }, risk: 'safe', undone_by: 'nothing' }, {
      handle: (call) => rows.filter((r) => r.user_id === call.principal.id).map((r) => ({ id: r.id, status: r.status })),
    }),
    defineAction<Ctx, Booking>(
      'bookings.confirm_booking',
      {
        ...base,
        record: 'Booking',
        input: { note: 'string|max:20|nullable', pin: 'string|nullable|secret' },
        output: { status: 'enum:pending,confirmed,cancelled', note: 'string|nullable' },
        who: { owner: true, scope: 'bookings:write' },
        risk: 'review',
        undone_by: 'bookings.cancel_booking',
        approval: 'none',
      },
      {
        load: own,
        preview: (_call, input, record) => ({ from: record?.status, to: 'confirmed', note: input['note'] ?? null }),
        previous: (_call, _input, record) => ({ status: record?.status }),
        handle: (_call, input, record) => {
          if (record === null) throw new Error('unreachable');
          handled.push('confirm');
          record.status = 'confirmed';
          record.note = (input['note'] as string | null | undefined) ?? record.note;
          return record; // carries internal_code: the output check must drop it
        },
      },
    ),
    defineAction<Ctx, Booking>(
      'bookings.cancel_booking',
      { ...base, record: 'Booking', who: { owner: true, scope: 'bookings:write' }, risk: 'safe', undone_by: 'bookings.confirm_booking', approval: 'none' },
      {
        load: own,
        handle: (_c, _i, record) => {
          if (record !== null) record.status = 'cancelled';
          return { ok: true };
        },
      },
    ),
    defineAction<Ctx, Booking>(
      'bookings.delete_booking',
      { ...base, record: 'Booking', who: { owner: true, scope: 'bookings:write' }, risk: 'confirm', undone_by: 'irreversible' },
      {
        load: own,
        handle: (_c, _i, record) => {
          handled.push('delete');
          rows = rows.filter((r) => r !== record);
          return { deleted: true };
        },
      },
    ),
    defineAction<Ctx>('bookings.update_settings', { ...base, input: { open: 'boolean' }, who: { permission: 'bookings.manage' }, risk: 'safe', undone_by: 'bookings.update_settings', surfaces: ['ui', 'solobrand'] }, {
      handle: (_c, input) => ({ open: input['open'] }),
    }),
    defineAction<Ctx>('bookings.summarize_bookings', { ...base, kind: 'read', who: { scope: 'bookings:read' }, risk: 'safe', undone_by: 'nothing', credits: 'metered', services: ['ai.summarize'] }, {
      handle: () => {
        handled.push('summarize');
        return { summary: 'ok' };
      },
    }),
    defineAction<Ctx>('availability.check_availability', { ...base, kind: 'read', input: { day: 'date' }, who: { public: true }, risk: 'safe', undone_by: 'nothing' }, {
      handle: () => ({ free: true }),
    }),
    defineAction<Ctx>('orders.list_my_orders', { ...base, kind: 'read', who: { buyer: true }, risk: 'safe', undone_by: 'nothing' }, {
      handle: () => [],
    }),
    defineAction<Ctx>('coupons.create_coupon', { ...base, input: { code: 'string' }, who: { permission: 'coupons.manage', scope: 'coupons:write' }, risk: 'safe', undone_by: 'coupons.create_coupon', approval: 'none' }, {
      handle: () => {
        throw new Error('D1_ERROR: password=hunter2 at row 3');
      },
    }, { plugin: 'solobrand.store.coupons' }),
    defineAction<Ctx>('coupons.check_coupon', { ...base, kind: 'read', input: { code: 'string' }, output: { valid: 'boolean' }, who: { scope: 'coupons:read' }, risk: 'safe', undone_by: 'nothing' }, {
      handle: (_c, input) => {
        if (input['code'] === 'gone') throw new AppError('not_found');
        if (input['code'] === 'bad') throw new AppError('validation_failed', 'validation.failed', { errors: { code: ['validation.required'] } });
        if (input['code'] === 'weird') return { valid: 'maybe' };
        return { valid: true, secret_margin: 42 };
      },
    }, { plugin: 'solobrand.store.coupons' }),
  ];
}

// ── In-memory ports (the D1 ones are M3's) ─────────────────────────────

function memoryConfirmations(): ConfirmationStore & { issued: number } {
  const map = new Map<string, { binding: ConfirmationBinding; expires: number }>();
  let n = 0;
  return {
    issued: 0,
    async issue(binding, expiresAt) {
      const id = `cf_${++n}_${Math.random().toString(36).slice(2)}`;
      map.set(id, { binding, expires: expiresAt.getTime() });
      this.issued++;
      return id;
    },
    async consume(id, binding, now) {
      const hit = map.get(id);
      map.delete(id);
      return hit !== undefined && hit.expires > now.getTime() && JSON.stringify(hit.binding) === JSON.stringify(binding);
    },
  };
}

function memoryIdempotency(): IdempotencyStore {
  const map = new Map<string, IdempotencyEntry>();
  return {
    async get(a, p, k) {
      return map.get(`${a}|${p}|${k}`) ?? null;
    },
    async put(a, p, k, entry) {
      map.set(`${a}|${p}|${k}`, entry);
    },
  };
}

const user = (id: number, scopes: readonly string[] | '*' = '*'): ActionPrincipal => ({ kind: 'user', id, scopes, via: { kind: 'app' } });
const guest: ActionPrincipal = { kind: 'guest', id: null, scopes: '*', via: { kind: 'app' } };
const buyer: ActionPrincipal = { kind: 'buyer', id: 7, scopes: '*', via: { kind: 'app' } };
const viaSoloBrand = (id: number): ActionPrincipal => ({ kind: 'user', id, scopes: '*', via: { kind: 'solobrand', actor: { email: 'Owner@Example.test', role: 'owner' } } });
const ctx: Ctx = { plugins: new Set(['solobrand.store.coupons']) };

let audit: ActionAuditEntry[];
let clock: Date;

function runner(extra: Partial<Parameters<typeof createActionRunner<Ctx>>[0]> = {}) {
  return createActionRunner<Ctx>({
    actions: actions(),
    active: (d, c) => d.plugin === null || c.plugins.has(d.plugin),
    can: (p, permission) => p.id === 1 && permission === 'bookings.manage',
    audit: { record: async (e) => void audit.push(e) },
    now: () => clock,
    ...extra,
  });
}

beforeEach(() => {
  rows = [
    { id: 1, user_id: 1, status: 'pending', note: null, internal_code: 'INT-1' },
    { id: 2, user_id: 2, status: 'pending', note: null, internal_code: 'INT-2' },
  ];
  handled = [];
  audit = [];
  clock = new Date('2026-12-21T12:00:00Z');
});

describe('gate 1 — exists, and its plugin is on', () => {
  it('an unknown action and a switched-off plugin answer the same', async () => {
    const r = runner();
    const unknown = await r.run('bookings.fly_booking', {}, { principal: user(1), surface: 'ui', context: ctx });
    expect(unknown).toMatchObject({ ok: false, status: 404, error: { code: 'unknown_action' } });
    const off = await r.run('coupons.check_coupon', { code: 'x' }, { principal: user(1, ['coupons:read']), surface: 'mcp', context: { plugins: new Set() } });
    expect(off.error?.code).toBe('unknown_action');
  });
});

describe('gate 1 fails closed for plugins (SB·6b)', () => {
  it("without `active`, a plugin's action does not exist; the app's own still do", async () => {
    const r = createActionRunner<Ctx>({ actions: actions(), can: () => true });
    expect((await r.run('coupons.check_coupon', { code: 'A' }, { principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx })).error?.code).toBe('unknown_action');
    expect((await r.available({ principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx })).map((d) => d.id)).not.toContain('coupons.check_coupon');
    expect((await r.run('bookings.list_bookings', {}, { principal: user(1, ['bookings:read']), surface: 'mcp', context: ctx })).ok).toBe(true);
  });
});

describe('gate 2 — surface', () => {
  it('refuses a surface the action did not declare', async () => {
    const r = runner();
    const res = await r.run('bookings.update_settings', { open: true }, { principal: user(1, ['x']), surface: 'mcp', context: ctx });
    expect(res).toMatchObject({ status: 403, error: { code: 'surface_off' } });
  });

  it('only a call SoloBrand signed is the solobrand surface, and it is nothing else', async () => {
    const r = runner();
    expect((await r.run('bookings.update_settings', { open: true }, { principal: user(1), surface: 'solobrand', context: ctx })).error?.code).toBe('surface_off');
    expect((await r.run('bookings.list_bookings', {}, { principal: viaSoloBrand(1), surface: 'ui', context: ctx })).error?.code).toBe('surface_off');
    expect((await r.run('bookings.update_settings', { open: true }, { principal: viaSoloBrand(1), surface: 'solobrand', context: ctx })).ok).toBe(true);
  });

  it('the screen is a session, never a key: a key cannot call itself ui to skip a confirm (SB·6)', async () => {
    const r = runner({ confirmations: memoryConfirmations() });
    const keyOnUi = await r.run('bookings.delete_booking', { id: 1 }, { principal: user(1, ['bookings:write']), surface: 'ui', context: ctx });
    expect(keyOnUi).toMatchObject({ status: 403, error: { code: 'surface_off' } });
    expect((await r.run('bookings.delete_booking', { id: 1 }, { principal: { ...viaSoloBrand(1) }, surface: 'ui', context: ctx })).error?.code).toBe('surface_off');
    expect(handled).toEqual([]);
    const listed = await r.available({ principal: user(1, ['bookings:write']), surface: 'ui', context: ctx });
    expect(listed).toEqual([]);
  });

  it('the app MCP is reached with a key, never a session', async () => {
    const r = runner();
    const res = await r.run('bookings.list_bookings', {}, { principal: user(1, '*'), surface: 'mcp', context: ctx });
    expect(res.error?.code).toBe('surface_off');
  });
});

describe('gate 3 — principal', () => {
  it('a guest is 401 unless the action is public', async () => {
    const r = runner();
    expect(await r.run('bookings.list_bookings', {}, { principal: guest, surface: 'ui', context: ctx })).toMatchObject({ status: 401, error: { code: 'unauthenticated' } });
    expect((await r.run('availability.check_availability', { day: '2026-12-24' }, { principal: guest, surface: 'ui', context: ctx })).ok).toBe(true);
  });

  it('a buyer only reaches what is open to buyers; the team does not reach buyer-only actions', async () => {
    const r = runner();
    expect((await r.run('bookings.list_bookings', {}, { principal: buyer, surface: 'ui', context: ctx })).error?.code).toBe('forbidden');
    expect((await r.run('orders.list_my_orders', {}, { principal: buyer, surface: 'ui', context: ctx })).ok).toBe(true);
    expect((await r.run('orders.list_my_orders', {}, { principal: user(1), surface: 'ui', context: ctx })).error?.code).toBe('forbidden');
  });

  it('nor when it declares a scope for the buyers’ assistants: user 1 with that scope is not buyer 1', async () => {
    const orders = defineAction<Ctx>('orders.list_orders', { label: { es: 'Pedidos', en: 'Orders' }, kind: 'read', who: { buyer: true, scope: 'orders:read' }, risk: 'safe', undone_by: 'nothing' }, { handle: (call) => ({ of: call.principal.id }) });
    const r = createActionRunner<Ctx>({ actions: [orders] });
    const mine = { kind: 'buyer', id: 1, scopes: ['orders:read'], via: { kind: 'app' } } as const;
    expect((await r.run('orders.list_orders', {}, { principal: mine, surface: 'mcp', context: ctx })).data).toEqual({ of: 1 });
    expect((await r.run('orders.list_orders', {}, { principal: { ...mine, scopes: [] }, surface: 'mcp', context: ctx })).error?.code).toBe('key_scope');
    for (const [scopes, surface] of [[['orders:read'], 'mcp'], ['*', 'ui']] as const) {
      const member = user(1, scopes);
      expect((await r.run('orders.list_orders', {}, { principal: member, surface, context: ctx })).error?.code).toBe('forbidden');
      expect(await r.available({ principal: member, surface, context: ctx })).toEqual([]);
    }
  });
});

describe('gate 3 — a buyer action with a scope (0.2.4, found by 7.32)', () => {
  it('a team user with that scope is not a buyer: forbidden on every surface, and not listed', async () => {
    const orders = defineAction<Ctx>('orders.list_orders', { label: { es: 'Pedidos', en: 'Orders' }, kind: 'read', who: { buyer: true, scope: 'orders:read' }, risk: 'safe', undone_by: 'nothing' }, { handle: (call) => ({ of: call.principal.id }) });
    const r = createActionRunner<Ctx>({ actions: [orders] });
    const buyer = { kind: 'buyer', id: 1, scopes: '*', via: { kind: 'app' } } as const;
    expect((await r.run('orders.list_orders', {}, { principal: buyer, surface: 'ui', context: ctx })).data).toEqual({ of: 1 });
    for (const [scopes, surface] of [[['orders:read'], 'mcp'], ['*', 'ui']] as const) {
      const member = user(1, scopes);
      expect((await r.run('orders.list_orders', {}, { principal: member, surface, context: ctx })).error?.code).toBe('forbidden');
      expect(await r.available({ principal: member, surface, context: ctx })).toEqual([]);
    }
  });
});

describe('gate 4 — the key scope (what the key can, not what the person can)', () => {
  it('a key without the action scope is refused; with it, it runs', async () => {
    const r = runner();
    expect(await r.run('bookings.list_bookings', {}, { principal: user(1, ['bookings:write']), surface: 'mcp', context: ctx })).toMatchObject({ status: 403, error: { code: 'key_scope' } });
    expect((await r.run('bookings.list_bookings', {}, { principal: user(1, ['bookings:read']), surface: 'mcp', context: ctx })).ok).toBe(true);
  });

  it('fails closed: an action that declares no scope cannot be run with a key at all', async () => {
    const r = runner();
    const noScope = defineAction<Ctx>('bookings.export_bookings', { ...base, kind: 'read', who: { permission: 'bookings.manage' }, risk: 'safe', undone_by: 'nothing' }, { handle: () => [] });
    const strict = createActionRunner<Ctx>({ actions: [noScope], can: () => true });
    const res = await strict.run('bookings.export_bookings', {}, { principal: user(1, ['bookings:read', 'bookings:write']), surface: 'mcp', context: ctx });
    expect(res.error?.code).toBe('key_scope');
  });
});

describe('gate 5 — the record, filtered by its owner', () => {
  it("someone else's row is 404, exactly like a row that does not exist (no IDOR, no oracle)", async () => {
    const r = runner();
    const opts = { principal: user(1, ['bookings:write']), surface: 'mcp' as const, context: ctx };
    const foreign = await r.run('bookings.cancel_booking', { id: 2 }, opts);
    const missing = await r.run('bookings.cancel_booking', { id: 999 }, opts);
    expect(foreign).toEqual(missing);
    expect(foreign).toMatchObject({ status: 404, error: { code: 'not_found' } });
    expect(rows.find((x) => x.id === 2)?.status).toBe('pending');
    expect((await r.run('bookings.cancel_booking', { id: '1; DROP' }, opts)).error?.code).toBe('not_found');
    expect((await r.run('bookings.cancel_booking', {}, opts)).error?.code).toBe('not_found');
  });
});

describe('gate 6 — permission', () => {
  it('a team permission is asked to the app; without `can` nobody holds one', async () => {
    expect((await runner().run('bookings.update_settings', { open: true }, { principal: user(2), surface: 'ui', context: ctx })).error?.code).toBe('forbidden');
    expect((await runner().run('bookings.update_settings', { open: true }, { principal: user(1), surface: 'ui', context: ctx })).ok).toBe(true);
    const noCan = createActionRunner<Ctx>({ actions: actions() });
    expect((await noCan.run('bookings.update_settings', { open: true }, { principal: user(1), surface: 'ui', context: ctx })).error?.code).toBe('forbidden');
  });

  it("the action's own authorize() can refuse", async () => {
    const strict = createActionRunner<Ctx>({
      actions: [defineAction<Ctx>('bookings.close_day', { ...base, who: { scope: 'x' }, risk: 'safe', undone_by: 'bookings.close_day' }, { authorize: () => false, handle: () => handled.push('closed') })],
    });
    expect((await strict.run('bookings.close_day', {}, { principal: user(1, ['x']), surface: 'mcp', context: ctx })).error?.code).toBe('forbidden');
    expect(handled).toEqual([]);
  });
});

describe('gate 7 — input', () => {
  it('invalid input is 422 with translated fields; undeclared fields never pass', async () => {
    const r = runner();
    const res = await r.run('bookings.confirm_booking', { id: 1, note: 'x'.repeat(30) }, { principal: user(1), surface: 'ui', context: ctx, locale: 'en' });
    expect(res).toMatchObject({ status: 422, error: { code: 'invalid_input' } });
    expect(res.error?.fields?.['note']?.[0]).toMatch(/20/);
    const es = await r.run('bookings.confirm_booking', { id: 1, note: 'x'.repeat(30) }, { principal: user(1), surface: 'ui', context: ctx, locale: 'es' });
    expect(es.error?.message).toBe('Los datos enviados no son válidos.');

    const ok = await r.run('bookings.confirm_booking', { id: 1, note: 'hi', user_id: 2, status: 'cancelled' }, { principal: user(1), surface: 'ui', context: ctx });
    expect(ok.ok).toBe(true);
    expect(rows[0]).toMatchObject({ user_id: 1, status: 'confirmed', note: 'hi' });
  });

  it('a body that is not an object has no fields', async () => {
    const res = await runner().run('availability.check_availability', ['2026-12-24'], { principal: guest, surface: 'ui', context: ctx });
    expect(res.error?.code).toBe('invalid_input');
  });
});

describe('preview', () => {
  it('shows what it would do and changes nothing', async () => {
    const res = await runner().run('bookings.confirm_booking', { id: 1, note: 'n' }, { principal: user(1), surface: 'ui', context: ctx, preview: true });
    expect(res).toEqual({ ok: true, status: 200, preview: { from: 'pending', to: 'confirmed', note: 'n' } });
    expect(rows[0]?.status).toBe('pending');
    expect(handled).toEqual([]);
  });
});

describe('gate 8 — confirm asks a human, every time', () => {
  it('first call: preview and a confirmation id, nothing runs; second, with the yes, runs once', async () => {
    const confirmations = memoryConfirmations();
    const r = runner({ confirmations });
    const opts = { principal: user(1, ['bookings:write']), surface: 'assistant' as const, context: ctx };
    const first = await r.run('bookings.delete_booking', { id: 1 }, opts);
    expect(first).toMatchObject({ ok: false, status: 409, error: { code: 'needs_confirmation' } });
    expect(first.preview).toEqual({ action: 'bookings.delete_booking', input: {} });
    expect(typeof first.confirmation_id).toBe('string');
    expect(handled).toEqual([]);

    // confirm without the id, or with an invented one: no.
    expect((await r.run('bookings.delete_booking', { id: 1 }, { ...opts, confirm: true })).error?.code).toBe('confirmation_invalid');
    expect((await r.run('bookings.delete_booking', { id: 1 }, { ...opts, confirm: true, confirmation_id: 'cf_forged' })).error?.code).toBe('confirmation_invalid');

    const yes = await r.run('bookings.delete_booking', { id: 1 }, { ...opts, confirm: true, confirmation_id: first.confirmation_id as string });
    expect(yes.ok).toBe(true);
    expect(handled).toEqual(['delete']);
  });

  it('a confirmation is single use, bound to the caller and to exactly that input, and expires', async () => {
    const confirmations = memoryConfirmations();
    const r = runner({ confirmations });
    rows.push({ id: 3, user_id: 1, status: 'pending', note: null, internal_code: 'INT-3' });
    const opts = { principal: user(1, ['bookings:write']), surface: 'assistant' as const, context: ctx };
    const first = await r.run('bookings.delete_booking', { id: 1 }, opts);
    const cid = first.confirmation_id as string;
    // Another row with the same id: refused (and the id is spent).
    expect((await r.run('bookings.delete_booking', { id: 3 }, { ...opts, confirm: true, confirmation_id: cid })).error?.code).toBe('confirmation_invalid');
    expect((await r.run('bookings.delete_booking', { id: 1 }, { ...opts, confirm: true, confirmation_id: cid })).error?.code).toBe('confirmation_invalid');

    // Another person with my id: refused.
    rows.push({ id: 4, user_id: 2, status: 'pending', note: null, internal_code: 'INT-4' });
    const mine = await r.run('bookings.delete_booking', { id: 1 }, opts);
    const theirs = await r.run('bookings.delete_booking', { id: 4 }, { principal: user(2, ['bookings:write']), surface: 'assistant', context: ctx, confirm: true, confirmation_id: mine.confirmation_id as string });
    expect(theirs.error?.code).toBe('confirmation_invalid');

    // Expired after ten minutes.
    const late = await r.run('bookings.delete_booking', { id: 1 }, opts);
    clock = new Date(clock.getTime() + 601_000);
    expect((await r.run('bookings.delete_booking', { id: 1 }, { ...opts, confirm: true, confirmation_id: late.confirmation_id as string })).error?.code).toBe('confirmation_invalid');
    expect(handled).toEqual([]);
  });

  it('without a confirmation store a confirm action can never run off-screen', async () => {
    const r = runner();
    const first = await r.run('bookings.delete_booking', { id: 1 }, { principal: user(1, ['bookings:write']), surface: 'assistant', context: ctx });
    expect(first.error?.code).toBe('needs_confirmation');
    expect(first.confirmation_id).toBeUndefined();
    expect((await r.run('bookings.delete_booking', { id: 1 }, { principal: user(1, ['bookings:write']), surface: 'assistant', context: ctx, confirm: true, confirmation_id: 'x' })).error?.code).toBe('confirmation_invalid');
    expect(handled).toEqual([]);
  });

  it('on the screen the person pressing the button is the yes', async () => {
    const res = await runner().run('bookings.delete_booking', { id: 1 }, { principal: user(1), surface: 'ui', context: ctx });
    expect(res.ok).toBe(true);
  });
});

describe('gate 9 — idempotency', () => {
  it('a repeated key answers the stored result without running twice; other input with it conflicts', async () => {
    const r = runner({ idempotency: memoryIdempotency() });
    const opts = { principal: user(1, ['bookings:write']), surface: 'mcp' as const, context: ctx, idempotency_key: 'retry-0001' };
    const first = await r.run('bookings.confirm_booking', { id: 1, note: 'a' }, opts);
    const again = await r.run('bookings.confirm_booking', { id: 1, note: 'a' }, opts);
    expect(first.ok).toBe(true);
    expect(again).toEqual({ ...first, replayed: true });
    expect(handled).toEqual(['confirm']);
    expect((await r.run('bookings.confirm_booking', { id: 1, note: 'b' }, opts)).error?.code).toBe('idempotency_conflict');
    expect((await r.run('bookings.confirm_booking', { id: 1 }, { ...opts, idempotency_key: 'short' })).error?.code).toBe('invalid_input');
  });

  it('what is kept for a replay never carries a secret (SB·6)', async () => {
    const r = runner({ idempotency: memoryIdempotency() });
    const opts = { principal: user(1), surface: 'ui' as const, context: ctx, idempotency_key: 'pin-key-001' };
    const first = await r.run('bookings.confirm_booking', { id: 1, note: 'n', pin: '4321' }, opts);
    expect(first.ok).toBe(true);
    const replay = await r.run('bookings.confirm_booking', { id: 1, note: 'n', pin: '4321' }, opts);
    expect(replay.replayed).toBe(true);
    const kept: IdempotencyEntry[] = [];
    const leaky = createActionRunner<Ctx>({
      actions: [defineAction<Ctx>('keys.rotate_key', { ...base, output: { secret: 'string|secret', api_token: 'string' }, who: { scope: 'keys:write' }, risk: 'safe', undone_by: 'keys.rotate_key', approval: 'none' }, { handle: () => ({ secret: 's3cr3t-value', api_token: 'tok-value' }) })],
      idempotency: { get: async () => null, put: async (_a, _p, _k, e) => void kept.push(e) },
    });
    const res = await leaky.run('keys.rotate_key', {}, { principal: user(1, ['keys:write']), surface: 'mcp', context: ctx, idempotency_key: 'rotate-0001' });
    expect(res.data).toEqual({ secret: 's3cr3t-value', api_token: 'tok-value' }); // delivered once, to the caller
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toMatch(/s3cr3t-value|tok-value/);
  });

  it('a guest has no idempotency key and never gets a confirmation id (SB·6)', async () => {
    const r = createActionRunner<Ctx>({
      actions: [
        defineAction<Ctx>('availability.hold_slot', { ...base, input: { day: 'date' }, who: { public: true }, risk: 'confirm', undone_by: 'irreversible' }, { handle: () => handled.push('hold') }),
      ],
      confirmations: memoryConfirmations(),
      idempotency: memoryIdempotency(),
    });
    const keyed = await runner({ idempotency: memoryIdempotency() }).run('availability.check_availability', { day: '2026-12-24' }, { principal: guest, surface: 'ui', context: ctx, idempotency_key: 'guest-key-01' });
    expect(keyed.error?.code).toBe('invalid_input');
    const ask = await r.run('availability.hold_slot', { day: '2026-12-24' }, { principal: guest, surface: 'assistant', context: ctx });
    expect(ask.error?.code).toBe('needs_confirmation');
    expect(ask.confirmation_id).toBeUndefined();
    expect((await r.run('availability.hold_slot', { day: '2026-12-24' }, { principal: guest, surface: 'assistant', context: ctx, confirm: true, confirmation_id: 'cf_any' })).error?.code).toBe('confirmation_invalid');
    expect(handled).toEqual([]);
  });

  it('keys are per principal: someone else reusing my key does not get my answer', async () => {
    const r = runner({ idempotency: memoryIdempotency() });
    await r.run('bookings.list_bookings', {}, { principal: user(1, ['bookings:read']), surface: 'mcp', context: ctx, idempotency_key: 'same-key-01' });
    const theirs = await r.run('bookings.list_bookings', {}, { principal: user(2, ['bookings:read']), surface: 'mcp', context: ctx, idempotency_key: 'same-key-01' });
    expect(theirs.replayed).toBeUndefined();
    expect(theirs.data).toEqual([{ id: 2, status: 'pending' }]);
  });
});

describe('credits — what end users spend, never without a daily cap', () => {
  it('a metered action is off on MCP without a cap, and not listed', async () => {
    const r = runner();
    const res = await r.run('bookings.summarize_bookings', {}, { principal: user(1, ['bookings:read']), surface: 'mcp', context: ctx });
    expect(res).toMatchObject({ status: 403, error: { code: 'credit_cap_missing' } });
    const listed = await r.available({ principal: user(1, ['bookings:read']), surface: 'mcp', context: ctx });
    expect(listed.map((d) => d.id)).not.toContain('bookings.summarize_bookings');
    expect(handled).toEqual([]);
  });

  it('a reached cap is 429; under the cap it runs; on the screen the gate does not apply', async () => {
    let verdict: Awaited<ReturnType<CreditGate['hold']>> = { ok: false, code: 'credit_cap_reached' };
    const released: unknown[] = [];
    const r = runner({ credits: { configured: async () => true, hold: async () => verdict, release: async (_c, h) => void released.push(h) } });
    const opts = { principal: user(1, ['bookings:read']), surface: 'mcp' as const, context: ctx };
    expect(await r.run('bookings.summarize_bookings', {}, opts)).toMatchObject({ status: 429, error: { code: 'credit_cap_reached' } });
    verdict = { ok: true, held: { amount: 2, day: '2026-12-21' } };
    expect((await r.run('bookings.summarize_bookings', {}, opts)).ok).toBe(true);
    expect(released).toEqual([]); // a run that succeeded keeps its hold
    expect((await r.available(opts)).map((d) => d.id)).toContain('bookings.summarize_bookings');
    expect((await runner().run('bookings.summarize_bookings', {}, { principal: user(1), surface: 'ui', context: ctx })).ok).toBe(true);
  });
});

describe('gate 10 — handle, output, errors', () => {
  it('the output keeps only its declared fields (what is not declared never leaks)', async () => {
    const res = await runner().run('bookings.confirm_booking', { id: 1 }, { principal: user(1), surface: 'ui', context: ctx });
    expect(res.data).toEqual({ status: 'confirmed', note: null });
    const coupon = await runner().run('coupons.check_coupon', { code: 'A' }, { principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx });
    expect(coupon.data).toEqual({ valid: true });
  });

  it('a json output field takes any JSON value, [] and {} included; missing or null only when declared so', async () => {
    const reply = (value: unknown, output: Record<string, string> = { items: 'json', name: 'string' }) =>
      createActionRunner<Ctx>({
        actions: [defineAction<Ctx>('lists.read_list', { ...base, kind: 'read', output, who: { scope: 'lists:read' }, risk: 'safe', undone_by: 'nothing' }, { handle: () => value })],
      }).run('lists.read_list', {}, { principal: user(1, ['lists:read']), surface: 'mcp', context: ctx });
    for (const items of [[], {}, '', 0, false, [{ a: 1 }], { b: [] }]) expect((await reply({ items, name: 'n' })).data, JSON.stringify(items)).toEqual({ items, name: 'n' });
    expect((await reply([{ items: [], name: 'a' }, { items: {}, name: 'b' }])).data).toEqual([{ items: [], name: 'a' }, { items: {}, name: 'b' }]);
    expect((await reply({ name: 'n' })).error?.code).toBe('output_invalid');
    expect((await reply({ items: null, name: 'n' })).error?.code).toBe('output_invalid');
    expect((await reply({ items: [] })).error?.code).toBe('output_invalid'); // the other fields are still checked
    expect((await reply({ items: null, name: 'n' }, { items: 'json|nullable', name: 'string' })).data).toEqual({ items: null, name: 'n' });
    expect((await reply({ name: 'n' }, { items: 'json|sometimes', name: 'string' })).data).toEqual({ name: 'n' });
    expect((await reply({ items: [], name: 'n', extra: 'x' })).data).toEqual({ items: [], name: 'n' }); // only declared fields
  });

  it('an output that breaks its declaration is output_invalid, reported to onError', async () => {
    const onError = vi.fn();
    const res = await runner({ onError }).run('coupons.check_coupon', { code: 'weird' }, { principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx });
    expect(res).toMatchObject({ status: 500, error: { code: 'output_invalid' } });
    expect(onError).toHaveBeenCalledOnce();
  });

  it('what handle throws never reaches the caller; AppErrors keep their meaning', async () => {
    const onError = vi.fn();
    const r = runner({ onError, can: () => true });
    const res = await r.run('coupons.create_coupon', { code: 'X' }, { principal: user(1, ['coupons:write']), surface: 'mcp', context: ctx, locale: 'en' });
    expect(res).toEqual({ ok: false, status: 500, error: { code: 'failed', message: 'The action failed.' } });
    expect(JSON.stringify(res)).not.toMatch(/hunter2|D1_ERROR/);
    expect(onError).toHaveBeenCalledOnce();
    expect(JSON.stringify(audit)).not.toMatch(/hunter2/);

    const gone = await r.run('coupons.check_coupon', { code: 'gone' }, { principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx });
    expect(gone).toMatchObject({ status: 404, error: { code: 'not_found' } });
    // A model's own «not found» text never shows: it would tell someone else's row from a missing one.
    const own = createActionRunner<Ctx>({
      actions: [defineAction<Ctx>('coupons.find_coupon', { ...base, kind: 'read', who: { scope: 'coupons:read' }, risk: 'safe', undone_by: 'nothing' }, { handle: () => { throw new AppError('not_found', 'db.model_not_found', { params: { table: 'coupons' } }); } })],
    });
    const hidden = await own.run('coupons.find_coupon', {}, { principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx, locale: 'en' });
    expect(hidden).toEqual({ ok: false, status: 404, error: { code: 'not_found', message: 'Not found.' } });
    const bad = await r.run('coupons.check_coupon', { code: 'bad' }, { principal: user(1, ['coupons:read']), surface: 'mcp', context: ctx, locale: 'en' });
    expect(bad).toMatchObject({ status: 422, error: { code: 'invalid_input', fields: { code: ['This field is required.'] } } });
  });
});

describe('audit', () => {
  it('every call off the screen leaves a redacted row; screen reads leave none', async () => {
    const r = runner();
    await r.run('bookings.list_bookings', {}, { principal: user(1), surface: 'ui', context: ctx });
    expect(audit).toEqual([]);
    await r.run('bookings.confirm_booking', { id: 1, note: 'n', pin: '4321', password: 'p' }, { principal: user(1, ['bookings:write']), surface: 'mcp', context: ctx });
    expect(audit).toHaveLength(1);
    const row = audit[0] as ActionAuditEntry;
    expect(row).toMatchObject({ action: 'bookings.confirm_booking', principal: 'user:1', surface: 'mcp', code: 'ok', status: 200, previous: { status: 'pending' }, output: { status: 'confirmed', note: 'n' } });
    expect(JSON.stringify(row)).not.toMatch(/4321|"p"/);
    expect((row.input as Record<string, unknown>)['pin']).toBe('[REDACTED]');
  });

  it('denials are audited too, and a call SoloBrand signed carries its actor', async () => {
    const r = runner();
    await r.run('bookings.cancel_booking', { id: 2 }, { principal: user(1, ['bookings:write']), surface: 'mcp', context: ctx });
    expect(audit[0]).toMatchObject({ code: 'not_found', status: 404 });
    await r.run('bookings.update_settings', { open: false }, { principal: viaSoloBrand(1), surface: 'solobrand', context: ctx });
    expect(audit[1]).toMatchObject({ code: 'ok', principal: 'user:1|solobrand:owner@example.test', via: { kind: 'solobrand', actor: { email: 'Owner@Example.test', role: 'owner' } } });
  });

  it('a lost audit row does not turn a done change into «failed» (it would run twice): it is reported', async () => {
    const onError = vi.fn();
    const r = runner({ onError, audit: { record: async () => Promise.reject(new Error('d1 down')) } });
    const res = await r.run('bookings.cancel_booking', { id: 1 }, { principal: user(1, ['bookings:write']), surface: 'mcp', context: ctx });
    expect(res.ok).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('events', () => {
  it('the declared CRM event goes out after success, redacted (SB·6); a failing emit never fails the action', async () => {
    const sent: unknown[] = [];
    const onError = vi.fn();
    const make = (emit: (c: unknown, e: string, d: unknown) => Promise<void>) =>
      createActionRunner<Ctx>({
        actions: [defineAction<Ctx>('keys.rotate_key', { ...base, output: { pin: 'string|secret', api_token: 'string', name: 'string' }, who: { scope: 'keys:write' }, risk: 'safe', undone_by: 'keys.rotate_key', approval: 'none', events: 'key.rotated' }, { handle: () => ({ pin: '9876', api_token: 'tok-value', name: 'main' }) })],
        emit,
        onError,
      });
    const res = await make(async (_c, e, d) => void sent.push([e, d])).run('keys.rotate_key', {}, { principal: user(1, ['keys:write']), surface: 'mcp', context: ctx });
    expect(res.ok).toBe(true);
    expect(sent).toEqual([['key.rotated', { pin: '[REDACTED]', api_token: '[REDACTED]', name: 'main' }]]);
    const failing = await make(async () => Promise.reject(new Error('down'))).run('keys.rotate_key', {}, { principal: user(1, ['keys:write']), surface: 'mcp', context: ctx });
    expect(failing.ok).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('available — what tools/list shows', () => {
  it('only what this principal with this credential can run on this surface', async () => {
    const r = runner();
    const reader = await r.available({ principal: user(1, ['bookings:read']), surface: 'mcp', context: ctx });
    expect(reader.map((d) => d.id).sort()).toEqual(['availability.check_availability', 'bookings.list_bookings']);
    const guestList = await r.available({ principal: guest, surface: 'ui', context: ctx });
    expect(guestList.map((d) => d.id)).toEqual(['availability.check_availability']);
    const off = await r.available({ principal: user(1, ['coupons:read']), surface: 'mcp', context: { plugins: new Set() } });
    expect(off.map((d) => d.id)).not.toContain('coupons.check_coupon');
  });

  it('asks once per plugin, and only about what this credential could reach', async () => {
    const make = (plugin: string, n: number, scope: string) =>
      Array.from({ length: n }, (_, i) => {
        const a = defineAction<Ctx>(`${plugin}.list_things_${i}`, { label: { es: 'Ver', en: 'List' }, kind: 'read', who: { user: true, scope }, risk: 'safe', undone_by: 'nothing', surfaces: ['mcp'] }, { handle: () => ({}) });
        return { ...a, declaration: { ...a.declaration, plugin } } as RegisteredAction<Ctx>;
      });
    const asked: (string | null)[] = [];
    const r = createActionRunner<Ctx>({
      actions: [...make('orders', 20, 'orders:read'), ...make('stock', 20, 'stock:read'), ...make('gone', 5, 'orders:read')],
      active: (d) => {
        asked.push(d.plugin);
        return d.plugin !== 'gone';
      },
    });
    const listed = await r.available({ principal: user(1, ['orders:read']), surface: 'mcp', context: ctx });
    expect(listed).toHaveLength(20);
    expect(listed.every((d) => d.plugin === 'orders')).toBe(true);
    expect(asked).toEqual(['orders', 'gone']);
    // Nothing is remembered from one call to the next: a plugin turned off is off at once.
    await r.available({ principal: user(1, ['orders:read']), surface: 'mcp', context: ctx });
    expect(asked).toEqual(['orders', 'gone', 'orders', 'gone']);
  });

  it('`active` decides for the whole plugin: one that looks at the action gives its first answer to them all', async () => {
    const two = ['first', 'second'].map((name) => {
      const a = defineAction<Ctx>(`shop.list_${name}`, { label: { es: 'Ver', en: 'List' }, kind: 'read', who: { user: true, scope: 'shop:read' }, risk: 'safe', undone_by: 'nothing', surfaces: ['mcp'] }, { handle: () => ({}) });
      return { ...a, declaration: { ...a.declaration, plugin: 'shop' } } as RegisteredAction<Ctx>;
    });
    const listed = async (active: (d: ActionDeclaration) => boolean) =>
      (await createActionRunner<Ctx>({ actions: two, active }).available({ principal: user(1, ['shop:read']), surface: 'mcp', context: ctx })).map((d) => d.id);
    expect(await listed((d) => d.plugin === 'shop')).toEqual(['shop.list_first', 'shop.list_second']);
    expect(await listed(() => false)).toEqual([]);
    // Not a way to hide one action: the contract says so, and this is what it means.
    expect(await listed((d) => d.id !== 'shop.list_first')).toEqual([]);
    expect(await listed((d) => d.id !== 'shop.list_second')).toEqual(['shop.list_first', 'shop.list_second']);
  });
});

describe('the registry', () => {
  it('refuses the same id twice', () => {
    const a = actions()[0] as RegisteredAction<Ctx>;
    expect(() => createActionRunner<Ctx>({ actions: [a, a] })).toThrow(/twice/);
  });

  it('principal keys never collide across people or SoloBrand actors', () => {
    expect(principalKey(user(1))).toBe('user:1');
    expect(principalKey(buyer)).toBe('buyer:7');
    expect(principalKey(guest)).toBe('guest');
    expect(principalKey(viaSoloBrand(1))).not.toBe(principalKey(user(1)));
  });

  it('the declarations are listed for the catalog', () => {
    expect(runner().declarations.map((d) => d.id)).toContain('bookings.confirm_booking');
  });

  it('a custom translator is used for every message', async () => {
    const r = runner({ translate: (locale, key) => `${locale}:${key}` });
    const res = await r.run('nope.nope_nope', {}, { principal: user(1), surface: 'ui', context: ctx, locale: 'en' });
    expect(res.error?.message).toBe('en:actions.error.unknown_action');
  });
});

describe('0.2.4: a 409 keeps its per-field detail, translated like the kernel does', () => {
  it('conflict with errors answers its fields in the app texts (attribute = the field); forbidden stays generic', async () => {
    const texts: Record<string, string> = { 'inventory.errors.short': 'No hay suficientes existencias de {attribute} ({left}).', 'inventory.errors.state': 'No se puede.' };
    const translate = (_l: string, key: string, params?: Readonly<Record<string, string | number>>) =>
      texts[key] === undefined ? key : (texts[key] ?? '').replace(/\{(\w+)\}/g, (_m, n: string) => String(params?.[n] ?? ''));
    const move = defineAction('inventory.record_movement', { label: { es: 'Mover', en: 'Move' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible' }, {
      handle: () => {
        throw new AppError('conflict', 'inventory.errors.state', { errors: { 'v:3': ['inventory.errors.short?left=2'] } });
      },
    });
    const deny = defineAction('inventory.lock_unit', { label: { es: 'Bloquear', en: 'Lock' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible' }, {
      handle: () => {
        throw new AppError('forbidden', 'inventory.errors.state', { errors: { x: ['inventory.errors.short'] } });
      },
    });
    const runner = createActionRunner({ actions: [move, deny], translate });
    const session = { kind: 'user', id: 1, scopes: '*', via: { kind: 'app' } } as const;
    const r = await runner.run('inventory.record_movement', {}, { principal: session, surface: 'ui', context: {} });
    expect(r).toMatchObject({ ok: false, status: 409, error: { code: 'conflict', message: 'No se puede.', fields: { 'v:3': ['No hay suficientes existencias de v:3 (2).'] } } });
    const f = await runner.run('inventory.lock_unit', {}, { principal: session, surface: 'ui', context: {} });
    expect(f.error?.code).toBe('forbidden');
    expect(f.error?.fields).toBeUndefined();
    expect(f.error?.message).not.toBe('No se puede.');
  });
});
