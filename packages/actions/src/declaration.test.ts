import { describe, expect, it } from 'vitest';
import type { ActionSpec } from './contracts.js';
import { catalogProblems, declarationProblems, declare } from './declaration.js';
import { defineAction } from './define.js';
import { parseActionField } from './fields.js';
import { actionsMessages } from './messages.js';

const confirmBooking: ActionSpec = {
  label: { es: 'Confirmar reserva', en: 'Confirm booking' },
  record: 'Booking',
  input: { note: 'string|max:200|nullable' },
  output: { status: 'enum:pending,confirmed,cancelled', note: 'string|nullable' },
  who: { owner: true, permission: 'bookings.manage', scope: 'bookings:write' },
  risk: 'review',
  autonomy: 'assisted',
  undone_by: 'bookings.cancel_booking',
  surfaces: ['ui', 'mcp', 'assistant', 'solobrand', 'flow'],
  route: 'POST /api/bookings/:id/confirm',
  events: 'booking.confirmed',
};

const keys = (id: string, spec: unknown): string[] => declarationProblems(id, spec).map((p) => p.key);

describe('declarationProblems', () => {
  it('accepts the design example as written', () => {
    expect(declarationProblems('bookings.confirm_booking', confirmBooking)).toEqual([]);
  });

  it('wants <module>.<verb>_<noun>, snake_case', () => {
    for (const bad of ['confirm_booking', 'bookings.confirm', 'Bookings.confirm_booking', 'bookings.confirmBooking', 'bookings.confirm-booking', 'bookings..x_y']) {
      expect(keys(bad, confirmBooking)).toContain('actions.spec.id');
    }
    expect(keys('store_orders.refund_order', { ...confirmBooking, record: 'Order' })).not.toContain('actions.spec.id');
  });

  it('wants the label in both languages', () => {
    expect(keys('bookings.confirm_booking', { ...confirmBooking, label: { es: 'Confirmar' } })).toContain('actions.spec.label');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, label: { es: 'Confirmar', en: '  ' } })).toContain('actions.spec.label');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, description: { en: 'x' } })).toContain('actions.spec.label');
  });

  it('money and irreversible need confirm; confirm is never auto', () => {
    expect(keys('bookings.refund_booking', { ...confirmBooking, money: true })).toContain('actions.spec.money_confirm');
    expect(keys('bookings.purge_booking', { ...confirmBooking, undone_by: 'irreversible' })).toContain('actions.spec.irreversible_confirm');
    expect(keys('bookings.purge_booking', { ...confirmBooking, undone_by: 'irreversible', risk: 'confirm', autonomy: 'auto' })).toContain('actions.spec.confirm_auto');
    expect(keys('bookings.purge_booking', { ...confirmBooking, undone_by: 'irreversible', risk: 'confirm', autonomy: 'manual' })).toEqual([]);
  });

  it('what costs is declared: credits need services and services need credits', () => {
    expect(keys('bookings.summarize_booking', { ...confirmBooking, credits: 'metered' })).toContain('actions.spec.credits_services');
    expect(keys('bookings.summarize_booking', { ...confirmBooking, services: ['ai.summarize'] })).toContain('actions.spec.services_credits');
    expect(keys('bookings.summarize_booking', { ...confirmBooking, credits: 'metered', services: ['ai.summarize'] })).toEqual([]);
    expect(keys('bookings.summarize_booking', { ...confirmBooking, credits: 'free', services: ['ai.summarize'] })).toContain('actions.spec.enum');
  });

  it('who is closed and must grant something real', () => {
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: {} })).toContain('actions.spec.who');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { public: false } })).toContain('actions.spec.who');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { owner: true, admin: true } })).toContain('actions.spec.who_key');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, record: undefined, who: { owner: true } })).toContain('actions.spec.owner_record');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { owner: true, public: true } })).toContain('actions.spec.public_owner');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { owner: 'yes' } })).toContain('actions.spec.who_flag');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { permission: 'manage' } })).toContain('actions.spec.permission');
    // A plugin's module may carry `-` (plugin.json → permissions: `ai-search.manage`), M9; nothing else loosens.
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { permission: 'ai-search.manage' } })).not.toContain('actions.spec.permission');
    for (const bad of ['-ai.manage', 'ai-.manage', 'Ai-search.manage', 'ai search.manage', 'ai-search']) {
      expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { permission: bad } })).toContain('actions.spec.permission');
    }
    expect(keys('bookings.confirm_booking', { ...confirmBooking, who: { scope: 'Bookings Write' } })).toContain('actions.spec.scope');
  });

  it('a change says how it is undone', () => {
    expect(keys('bookings.confirm_booking', { ...confirmBooking, undone_by: 'nothing' })).toContain('actions.spec.undone_change');
    expect(keys('bookings.list_bookings', { ...confirmBooking, record: undefined, who: { scope: 'bookings:read' }, kind: 'read', undone_by: 'nothing' })).toEqual([]);
    expect(keys('bookings.list_bookings', { ...confirmBooking, record: undefined, who: { scope: 'bookings:read' }, route: 'GET /api/bookings', undone_by: 'nothing' })).toEqual([]);
    expect(keys('bookings.confirm_booking', { ...confirmBooking, undone_by: 'later' })).toContain('actions.spec.undone_by');
  });

  it('fields, surfaces, route, events and unknown keys', () => {
    expect(keys('bookings.confirm_booking', { ...confirmBooking, input: { note: 'strin' } })).toContain('actions.spec.field_type');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, input: { note: 'string|nulable' } })).toContain('actions.spec.field_rule');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, input: { Note: 'string' } })).toContain('actions.spec.field_name');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, input: { status: "enum:a,b'c" } })).toContain('actions.spec.field_enum');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, input: { id: 'integer' } })).toContain('actions.spec.record_id');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, input: 'note' })).toContain('actions.spec.fields');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, surfaces: [] })).toContain('actions.spec.surfaces');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, surfaces: ['mcp', 'mcp'] })).toContain('actions.spec.surfaces');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, surfaces: ['email'] })).toContain('actions.spec.surfaces');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, route: 'POST api/x' })).toContain('actions.spec.route');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, events: 'Booking Confirmed' })).toContain('actions.spec.events');
    expect(keys('bookings.confirm_booking', { ...confirmBooking, handler: 'x' })).toContain('actions.spec.unknown_key');
    expect(keys('bookings.confirm_booking', null)).toContain('actions.spec.not_object');
  });
});

describe('declare', () => {
  it('status: the screen route answers a success with it (200 by default; 201 or 202 if declared)', () => {
    const base: ActionSpec = { label: { es: 'Crear', en: 'Create' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible' };
    expect(declare('notes.create_note', base).status).toBe(200);
    expect(declare('notes.create_note', { ...base, status: 201 }).status).toBe(201);
    expect(declarationProblems('notes.create_note', { ...base, status: 201 })).toEqual([]);
    expect(declarationProblems('notes.create_note', { ...base, status: 204 })).toEqual([]);
    expect(declarationProblems('notes.create_note', { ...base, status: 203 } as unknown as ActionSpec).map((p) => p.key)).toEqual(['actions.spec.status']);
    // middleware: the app's named ones, for its screen route only.
    expect(declare('notes.create_note', base).middleware).toEqual([]);
    expect(declarationProblems('notes.create_note', { ...base, middleware: ['public-form', 'throttle:api'] })).toEqual([]);
    for (const bad of [['Public'], ['a', 'a'], 'public-form', [''], Array.from({ length: 9 }, (_, i) => `m${i}`)]) {
      expect(declarationProblems('notes.create_note', { ...base, middleware: bad } as unknown as ActionSpec).map((p) => p.key), JSON.stringify(bad)).toEqual(['actions.spec.middleware']);
    }
    // body_limit: whole bytes, 1..64 MiB.
    expect(declare('notes.create_note', base).body_limit).toBeNull();
    expect(declarationProblems('notes.create_note', { ...base, body_limit: 4 * 1024 * 1024 })).toEqual([]);
    for (const bad of [0, 1.5, 64 * 1024 * 1024 + 1, '1mb']) expect(declarationProblems('notes.create_note', { ...base, body_limit: bad } as unknown as ActionSpec).map((p) => p.key), String(bad)).toEqual(['actions.spec.body_limit']);
    // camelCase fields (the screens send priceCents, productId): a field starts lowercase.
    expect(declarationProblems('notes.create_note', { ...base, input: { priceCents: 'integer', product_id: 'integer' } })).toEqual([]);
  });

  it('applies the defaults of the design', () => {
    const list = declare('bookings.list_bookings', { label: { es: 'a', en: 'a' }, who: { scope: 'bookings:read' }, risk: 'safe', undone_by: 'nothing', route: 'GET /api/bookings' });
    expect(list).toMatchObject({ kind: 'read', autonomy: 'auto', credits: 'none', services: [], record: null, output: null, plugin: null });
    expect(list.surfaces).toEqual(['ui', 'mcp', 'assistant', 'solobrand', 'flow']);
    const del = declare('bookings.delete_booking', { ...confirmBooking, autonomy: undefined, risk: 'confirm', undone_by: 'irreversible' } as unknown as ActionSpec);
    expect(del).toMatchObject({ kind: 'change', autonomy: 'manual' });
    const metered = declare('bookings.summarize_booking', { ...confirmBooking, autonomy: undefined, kind: 'read', credits: 'metered', services: ['ai.summarize'] } as unknown as ActionSpec);
    expect(metered.autonomy).toBe('assisted'); // metered reads are not auto by default
    expect(Object.isFrozen(list)).toBe(true);
  });
});

describe('catalogProblems', () => {
  it('finds duplicates and undone_by that names nothing', () => {
    const a = declare('bookings.confirm_booking', confirmBooking);
    const keysOf = catalogProblems([a, a]).map((p) => p.key);
    expect(keysOf).toContain('actions.spec.duplicate');
    expect(keysOf).toContain('actions.spec.undone_unknown');
    const cancel = declare('bookings.cancel_booking', { ...confirmBooking, undone_by: 'bookings.confirm_booking' });
    expect(catalogProblems([a, cancel])).toEqual([]);
    expect(catalogProblems([declare('orders.refund_order', confirmBooking, 'Bad Plugin')]).map((p) => p.key)).toContain('actions.spec.plugin');
  });
});

describe('defineAction', () => {
  it('refuses at boot a declaration with problems, and a record without load', () => {
    expect(() => defineAction('bookings.confirm_booking', { ...confirmBooking, risk: 'maybe' } as unknown as ActionSpec, { handle: () => null })).toThrow(/not a valid action/);
    expect(() => defineAction('bookings.confirm_booking', confirmBooking, { handle: () => null })).toThrow(/needs load/);
    const ok = defineAction('bookings.confirm_booking', confirmBooking, { load: () => null, handle: () => null }, { plugin: 'solobrand.store.bookings' });
    expect(ok.declaration.plugin).toBe('solobrand.store.bookings');
  });
});

describe('fields', () => {
  it('turns a field spec into rules, presence first, secret apart', () => {
    const f = parseActionField('code', 'string|max:12|secret');
    expect(f.ok && f.field).toMatchObject({ secret: true, nullable: false, rules: ['required', 'string', 'max:12'] });
    const e = parseActionField('status', 'enum:a,b|nullable|sometimes');
    expect(e.ok && e.field.rules).toEqual(['sometimes', 'nullable', 'string', 'in:a,b']);
    expect(parseActionField('n', 'integer|min:x').ok).toBe(false);
  });
});

describe('messages', () => {
  it('es and en carry the same keys, and every problem key has a text', () => {
    expect(Object.keys(actionsMessages.es).sort()).toEqual(Object.keys(actionsMessages.en).sort());
    const seen = new Set<string>();
    const specs: unknown[] = [
      { ...confirmBooking, money: true, who: {}, undone_by: 'nothing', surfaces: [], route: 'x', events: 'X', label: {}, x: 1, input: { Bad: 'nope|x' }, credits: 'metered' },
      { ...confirmBooking, services: ['ai.x'], record: 'bad', who: { owner: 'x', permission: 'x', scope: 'X X', admin: true, public: true } },
      null,
    ];
    for (const s of specs) for (const p of declarationProblems('bad', s)) seen.add(p.key);
    for (const k of seen) expect(actionsMessages.en[k], k).toBeTypeOf('string');
  });
});
