import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec } from '../contracts.js';
import { parseField } from '../pieces/backend/index.js';
import { parseFieldSpec } from './fields.js';
import { generatorMessages } from './messages.js';
import { parseSpec, specFields, validateSpec } from './parse.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(readFileSync(join(here, '../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;

const base = (over: Record<string, unknown> = {}, models: Record<string, unknown> = { Customer: { fields: { name: 'string' } } }): unknown => ({ app: 'store', models, ...over });
const paths = (json: unknown): string[] => validateSpec(json).map((i) => i.path);

describe('parseSpec', () => {
  it('accepts the bookings fixture and returns it as an AppSpec', () => {
    const r = parseSpec(fixture);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual(fixture);
  });

  it('accepts JSON text, and refuses text that is not JSON', () => {
    expect(parseSpec(JSON.stringify(fixture)).ok).toBe(true);
    const bad = parseSpec('{ nope');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.errors).toEqual({ $: ['generator.spec.not_json'] });
  });

  it('returns validation_failed with every problem keyed by its JSON path', () => {
    const r = parseSpec(base({ app: 'Mi_Store' }, { customer: { fields: { Name: 'strng' } } }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe('validation_failed');
    expect(r.error.messageKey).toBe('generator.spec_invalid');
    expect(r.error.errors).toEqual({
      app: ['generator.spec.app_name'],
      'models.customer': ['generator.spec.model_name'],
      'models.customer.fields.Name': ['generator.spec.field_name', 'generator.spec.unknown_type'],
    });
    expect(r.error instanceof Error && r.error.message).toContain('models.customer.fields.Name: Unknown field type "strng"');
  });

  it('currency (P24-136): a base and the codes also shown, ISO 4217, no repeats, the base not among them', () => {
    expect(paths(base({ currency: { base: 'MXN', display: ['USD', 'EUR'] } }))).toEqual([]);
    expect(paths(base({ currency: { base: 'MXN' } }))).toEqual([]);
    expect(paths(base({ currency: { base: 'mxn' } }))).toEqual(['currency.base']);
    expect(paths(base({ currency: { display: ['USD'] } }))).toEqual(['currency.base']);
    expect(paths(base({ currency: { base: 'MXN', show: ['USD'] } }))).toEqual(['currency.show']);
    expect(validateSpec(base({ currency: { base: 'MXN', display: ['USD', 'USD', 'MXN'] } })).map((i) => [i.path, i.key])).toEqual([
      ['currency.display[1]', 'generator.spec.duplicate'],
      ['currency.display[2]', 'generator.spec.currency_display_base'],
    ]);
  });

  it('names the path of shape errors and unknown keys (typos never pass silently)', () => {
    expect(paths({ models: {} })).toEqual(['app']);
    expect(paths(base({ locales: ['fr'] }))).toEqual(['locales[0]']);
    expect(paths(base({}, { Customer: { fields: { a: 'string' }, belong_to: ['X'] } }))).toEqual(['models.Customer.belong_to']);
    expect(paths(base({}, { Customer: { fields: { a: 'string' }, actions: ['index', 'list'] } }))).toEqual(['models.Customer.actions[1]']);
    expect(paths(base({}, { Customer: { fields: { a: 3 } } }))).toEqual(['models.Customer.fields.a']);
    expect(paths(base({ auth: { api_tokens: true } }))).toEqual(['auth.api_tokens']);
  });

  it('requires kebab-case app names and PascalCase model names', () => {
    for (const ok of ['store', 'my-store', 'a1-b2']) expect(paths(base({ app: ok }))).toEqual([]);
    for (const bad of ['Store', 'mi_store', 'mi--store', '-x', 'x-', '1x', '']) expect(paths(base({ app: bad }))).toEqual(['app']);
    for (const ok of ['Booking', 'ExtraService', 'Item2']) expect(paths(base({}, { [ok]: { fields: { a: 'string' } } }))).toEqual([]);
    for (const bad of ['booking', 'Service_Extra', 'SERVICE', 'User']) expect(paths(base({}, { [bad]: { fields: { a: 'string' } } }))).toEqual([`models.${bad}`]);
    // No model is a valid app: what `sb new` writes, and an app made of plugins (P24-177).
    expect(paths(base({}, {}))).toEqual([]);
  });

  it('relations must reference declared models (User is the auth table)', () => {
    const r = validateSpec(base({}, { Booking: { fields: { a: 'string' }, belongs_to: ['Customer', 'User'], has_many: ['DiningTable', 'User'] } }));
    expect(r.map((i) => [i.path, i.key])).toEqual([
      ['models.Booking.belongs_to[0]', 'generator.spec.unknown_model'],
      ['models.Booking.has_many[0]', 'generator.spec.unknown_model'],
      ['models.Booking.has_many[1]', 'generator.spec.unknown_model'],
    ]);
    expect(r[0]?.message).toContain('Unknown model "Customer"');
  });

  it('refuses reserved columns, the owner column and belongs_to keys as fields', () => {
    const r = validateSpec(base({}, {
      Customer: { fields: { a: 'string' } },
      Booking: { fields: { id: 'integer', created_at: 'datetime', user_id: 'integer', customer_id: 'integer' }, belongs_to: ['Customer'], policy: { owner: 'user_id' } },
    }));
    expect(r.map((i) => [i.path, i.key])).toEqual([
      ['models.Booking.fields.id', 'generator.spec.reserved_field'],
      ['models.Booking.fields.created_at', 'generator.spec.reserved_field'],
      ['models.Booking.fields.user_id', 'generator.spec.owner_declared'],
      ['models.Booking.fields.customer_id', 'generator.spec.foreign_key_field'],
    ]);
  });

  it('scopes must be declared in auth.api_tokens, and policy/events actions must exist', () => {
    const r = validateSpec(base({ auth: { api_tokens: { scopes: ['dining_tables:write'] } } }, {
      DiningTable: {
        fields: { a: 'string' },
        actions: ['index', 'store'],
        policy: { public: ['show'], scopes: { store: 'dining_tables:write', index: 'dining_tables:read' } },
        events: { destroy: 'dining_table.deleted', store: 'Created' },
        searchable: ['b'],
      },
    }));
    expect(r.map((i) => [i.path, i.key])).toEqual([
      ['models.DiningTable.policy.public[0]', 'generator.spec.action_not_declared'],
      ['models.DiningTable.policy.scopes.index', 'generator.spec.unknown_scope'],
      ['models.DiningTable.events.store', 'generator.spec.event_name'],
      ['models.DiningTable.events.destroy', 'generator.spec.action_not_declared'],
      ['models.DiningTable.searchable[0]', 'generator.spec.unknown_field'],
    ]);
  });

  it('reports repeated values', () => {
    expect(paths(base({}, { Customer: { fields: { a: 'string' }, actions: ['index', 'index'] } }))).toEqual(['models.Customer.actions[1]']);
  });
});

describe('parseFieldSpec', () => {
  it('parses type, modifiers and rules into a typed field', () => {
    const r = parseFieldSpec('name', 'string|max:120|unique|alpha_dash|starts_with:a');
    expect(r).toEqual({
      ok: true,
      field: { name: 'name', spec: 'string|max:120|unique|alpha_dash|starts_with:a', type: 'string', nullable: false, unique: true, index: false, hidden: false, readonly: false, min: null, max: 120, default: undefined, values: [], rules: ['alpha_dash', 'starts_with:a'] },
    });
    const e = parseFieldSpec('status', 'enum:a,b|default:b|nullable');
    expect(e.ok && e.field).toMatchObject({ type: 'enum', values: ['a', 'b'], default: 'b', nullable: true });
    const b = parseFieldSpec('active', 'bool|default:true');
    expect(b.ok && b.field).toMatchObject({ type: 'boolean', default: true });
  });

  it('collects every problem of a field', () => {
    const keys = (s: string): string[] => {
      const r = parseFieldSpec('f', s);
      return r.ok ? [] : r.issues.map((i) => i.key);
    };
    expect(keys('strng')).toEqual(['generator.spec.unknown_type']);
    expect(keys('string|nulable')).toEqual(['generator.spec.unknown_rule']);
    expect(keys('integer|min:x|max:')).toEqual(['generator.spec.bad_number', 'generator.spec.bad_number']);
    expect(keys('integer|min:5|max:1')).toEqual(['generator.spec.min_over_max']);
    expect(keys('enum')).toEqual(['generator.spec.enum_values']);
    expect(keys('enum:a,a')).toEqual(['generator.spec.enum_duplicate']);
    expect(keys('enum:a,b|default:c')).toEqual(['generator.spec.enum_default']);
    expect(keys('string|nullable|nullable')).toEqual(['generator.spec.duplicate_modifier']);
  });

  it('agrees with the backend pieces on every field of the fixture and common specs', () => {
    const specs = ['string', 'string|max:120', 'integer|min:1|max:20', 'money', 'enum:a,b,c', 'datetime|nullable', 'boolean|default:true', 'email|unique|hidden', 'text|index', 'integer|default:3', 'phone_e164|nullable', 'string|alpha_dash|starts_with:x'];
    for (const [model, fields] of Object.entries(specFields(fixture))) {
      for (const f of fields) expect({ ...parseField(model, f.name, f.spec), spec: f.spec }).toEqual(f);
    }
    for (const s of specs) {
      const mine = parseFieldSpec('f', s);
      expect(mine.ok).toBe(true);
      if (mine.ok) expect({ ...parseField('M', 'f', s), spec: s }).toEqual(mine.field);
    }
  });
});

describe('app.json actions (M6)', () => {
  const owned = { Booking: { fields: { status: 'enum:pending,confirmed' }, policy: { owner: 'user_id' } }, Note: { fields: { body: 'text' } } };
  const confirm = { label: { es: 'Confirmar', en: 'Confirm' }, record: 'Booking', who: { owner: true }, risk: 'review', undone_by: 'bookings.update_booking', route: 'POST /api/bookings/:id/confirm' };
  const spec = (actions: Record<string, unknown>, over: Record<string, unknown> = {}): unknown => base({ actions, ...over }, owned);
  const problems = (json: unknown): string[] => validateSpec(json).map((i) => `${i.path} ${i.key}${i.params['rule'] !== undefined ? ` ${String(i.params['rule'])}` : ''}`);

  it('accepts a declaration that names what exists', () => {
    expect(problems(spec({ 'bookings.confirm_booking': confirm }))).toEqual([]);
  });

  it("reports @solobrand/actions' own problems at the declaration's path", () => {
    const out = problems(spec({ 'bookings.confirm_booking': { ...confirm, label: { es: 'x' }, risk: 'maybe' } }));
    expect(out).toContain('actions.bookings.confirm_booking.label generator.spec.action actions.spec.label');
    expect(out).toContain('actions.bookings.confirm_booking.risk generator.spec.action actions.spec.enum');
    expect(problems(spec({ 'Bookings.Confirm': confirm }))).toContain('actions.Bookings.Confirm generator.spec.action actions.spec.id');
  });

  it('names a model, an owner column, a token scope and an action that exist', () => {
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, record: 'Order' } }))).toContain('actions.bookings.confirm_booking.record generator.spec.unknown_model');
    expect(problems(spec({ 'notes.pin_note': { ...confirm, record: 'Note', route: 'POST /api/notes/:id/pin' } }))).toContain('actions.notes.pin_note.who.owner generator.spec.action_owner');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, who: { owner: true, buyer: true } } }))).toContain('actions.bookings.confirm_booking.who generator.spec.action_owner_buyer');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, who: { owner: true, scope: 'bookings:write' } } }))).toContain('actions.bookings.confirm_booking.who.scope generator.spec.scope_unknown');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, who: { owner: true, scope: 'bookings:write' } } }, { auth: { api_tokens: { scopes: ['bookings:write'] } } }))).toEqual([]);
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, undone_by: 'bookings.unconfirm_booking' } }))).toContain('actions.bookings.confirm_booking.undone_by generator.spec.action_unknown');
  });

  it('actions_exempt: a write route with a reason', () => {
    expect(problems(spec({}, { actions_exempt: { 'POST /api/webhooks/stripe': 'Stripe calls it, signed' } }))).toEqual([]);
    expect(problems(spec({}, { actions_exempt: { 'GET /api/x': 'reads are not locked' } })).length).toBeGreaterThan(0);
    expect(problems(spec({}, { actions_exempt: { 'POST /api/x': '' } })).length).toBeGreaterThan(0);
  });

  it('does not declare the CRUD again, and keeps routes under /api, with :id only on a record, and unique', () => {
    expect(problems(spec({ 'bookings.update_booking': { ...confirm, undone_by: 'bookings.update_booking' } }))).toContain('actions.bookings.update_booking generator.spec.action_crud');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, route: 'POST /bookings/:id/confirm' } }))).toContain('actions.bookings.confirm_booking.route generator.spec.action_route_api');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, route: 'POST /api/bookings/confirm' } }))).toContain('actions.bookings.confirm_booking.route generator.spec.action_route_id');
    const open = { label: { es: 'x', en: 'x' }, kind: 'read', who: { public: true }, risk: 'safe', undone_by: 'nothing' };
    expect(problems(spec({ 'stats.show_stats': { ...open, route: 'GET /api/stats/:day' } }))).toContain('actions.stats.show_stats.route generator.spec.action_route_params');
    // 0.2.5: a record of the app's own tables is allowed (its load is a hueco), except with who.owner; buyers under /api/buyer.
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, record: 'SitePage', who: { user: true } } }))).not.toContain('actions.bookings.confirm_booking.record generator.spec.unknown_model');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, record: 'SitePage', who: { owner: true } } }))).toContain('actions.bookings.confirm_booking.record generator.spec.unknown_model');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, who: { buyer: true } } }))).toContain('actions.bookings.confirm_booking.route generator.spec.action_route_buyer');
    expect(problems(spec({ 'bookings.confirm_booking': { ...confirm, who: { user: true }, route: 'POST /api/buyer/bookings/:id/confirm' } }))).toContain('actions.bookings.confirm_booking.route generator.spec.action_route_buyer');
    // Besides :id, a path param is an input field the action declares (0.2.2); :id stays the record's.
    expect(problems(spec({ 'stats.show_stats': { ...open, input: { day: 'date' }, route: 'GET /api/stats/:day' } }))).not.toContain('actions.stats.show_stats.route generator.spec.action_route_params');
    expect(problems(spec({ 'stats.show_stats': { ...open, input: { day: 'date' }, route: 'GET /api/stats/:id' } }))).toContain('actions.stats.show_stats.route generator.spec.action_route_params');
    expect(problems(spec({ 'stats.show_stats': { ...open, route: 'GET /api/stats' }, 'stats.count_stats': { ...open, route: 'GET /api/stats' } }))).toContain('actions.stats.count_stats.route generator.spec.action_route_taken');
  });
});

describe('messages', () => {
  it('every key exists in es and en', () => {
    expect(Object.keys(generatorMessages.es).sort()).toEqual(Object.keys(generatorMessages.en).sort());
  });
});

describe('app.schema.json', () => {
  const schema = JSON.parse(readFileSync(join(here, '../../schema/app.schema.json'), 'utf8')) as {
    properties: Record<string, unknown>;
    $defs: { model: { properties: Record<string, unknown> }; fieldSpec: { pattern: string } };
  };
  it('lists the same keys as the parser', () => {
    expect(Object.keys(schema.properties).sort()).toEqual(['$schema', 'actions', 'actions_exempt', 'app', 'auth', 'currency', 'framework', 'locales', 'models', 'naming', 'public', 'storage']);
    expect(Object.keys(schema.$defs.model.properties).sort()).toEqual(['actions', 'belongs_to', 'contact', 'events', 'fields', 'has_many', 'labels', 'on_delete', 'plural', 'policy', 'searchable', 'soft_deletes', 'ui']);
  });
  it('its field pattern accepts every field of the fixture and rejects an unknown type', () => {
    const re = new RegExp(schema.$defs.fieldSpec.pattern);
    for (const m of Object.values(fixture.models)) for (const s of Object.values(m.fields)) expect(re.test(s)).toBe(true);
    expect(re.test('strng')).toBe(false);
  });
});

describe('app.json with a repeated key (P6, 7.28: a merge that left two `actions` blocks)', () => {
  it('is refused with the path of each repeated key; strings that look like keys or braces do not confuse it', async () => {
    const { duplicateJsonKeys, parseSpec } = await import('./parse.js');
    const twice = '{ "app": "shop", "models": {}, "actions": { "a.do_one": {} }, "actions": { "b.do_two": {} } }';
    expect(duplicateJsonKeys(twice)).toEqual(['actions']);
    const r = parseSpec(twice);
    expect(r.ok).toBe(false);
    expect(r.ok ? {} : r.error.errors).toEqual({ actions: ['generator.spec.duplicate_key'] });
    expect(duplicateJsonKeys('{ "models": { "Booking": { "fields": { "name": "string", "name": "text" } } } }')).toEqual(['models.Booking.fields.name']);
    expect(duplicateJsonKeys('{ "a": [ { "x": 1 }, { "x": 2 } ], "b": "\\"a\\": {", "c": "}", "a2": { "a": 1 } }')).toEqual([]);
    expect(duplicateJsonKeys('{ "list": [ { "k": 1, "k": 2 } ] }')).toEqual(['list[0].k']);
  });
});

describe('sb verify / sb generate read app.json through readSpec: a repeated key stops them', () => {
  it('readSpec answers spec_invalid with the repeated key, not a spec with a block missing', async () => {
    const { readSpec } = await import('../checks/support.js');
    const { memoryFileSystem } = await import('../engine/fs.js');
    const fs = memoryFileSystem({ 'app.json': '{ "app": "shop", "models": { "Note": { "fields": { "body": "text" } } }, "actions": {}, "actions": {} }' });
    const r = await readSpec(fs, '');
    expect(r.ok).toBe(false);
    expect(r.ok ? [] : r.findings.map((f) => [f.kind, f.messageKey, f.params?.['key']])).toEqual([['spec_invalid', 'generator.spec.duplicate_key', 'actions']]);
  });
});

describe("undone_by may name a plugin's action (0.2.8, store.import_products in sb-app-9)", () => {
  const spec = (undone: string) => ({
    app: 'shop',
    models: { Note: { fields: { title: 'string' } } },
    actions: {
      'store.import_products': { label: { es: 'Cargar', en: 'Load' }, description: { es: 'Cargar', en: 'Load' }, who: { user: true }, risk: 'review', undone_by: undone, route: 'POST /api/store/products/import' },
    },
  });

  it('is refused without that plugin, accepted when a plugin of the app declares it', async () => {
    const keys = (issues: readonly { key: string }[]) => issues.map((i) => i.key);
    expect(keys(validateSpec(spec('catalog.delete_product')))).toContain('generator.spec.action_unknown');
    expect(validateSpec(spec('catalog.delete_product'), { pluginActions: new Map([['catalog.delete_product', { user: true }]]) })).toEqual([]);
    // Another who (SB·6): whoever may do it must be able to undo it.
    expect(keys(validateSpec(spec('catalog.delete_product'), { pluginActions: new Map([['catalog.delete_product', { owner: true }]]) }))).toEqual(['generator.spec.action_undo_who']);
    const { memoryFileSystem } = await import('../engine/fs.js');
    const { readSpec } = await import('../checks/support.js');
    const fs = memoryFileSystem({
      'app.json': JSON.stringify(spec('catalog.delete_product')),
      'plugins/shop.catalog/plugin.json': JSON.stringify({ id: 'shop.catalog', actions: { 'catalog.delete_product': { who: { user: true } } } }),
    });
    expect((await readSpec(fs, '')).ok).toBe(true);
    fs.files.delete('plugins/shop.catalog/plugin.json');
    expect((await readSpec(fs, '')).ok).toBe(false);
  });
});
