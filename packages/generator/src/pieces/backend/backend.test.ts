import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec } from '../../contracts.js';
import { backendPieces, FieldSpecError, generateBackend, ModelSpecError, parseField } from './index.js';
import { migrationOrder, modelInfo } from './info.js';
import { pluralWord, resourceName, tableName } from './naming.js';
import { parseSpec } from '../../spec/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (): AppSpec => JSON.parse(readFileSync(join(here, '../../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;

const byPath = (spec: AppSpec): Map<string, string> => new Map(generateBackend(spec).map((f) => [f.path, f.contents]));
const file = (spec: AppSpec, path: string): string => {
  const c = byPath(spec).get(path);
  if (c === undefined) throw new Error(`not generated: ${path}`);
  return c;
};

describe('snapshots over fixtures/bookings.app.json', () => {
  const files = generateBackend(fixture());
  it('generates the expected set of files', () => {
    expect(files.map((f) => `${f.kind} ${f.generator} ${f.path}`)).toMatchSnapshot();
  });
  for (const f of files) {
    it(f.path, async () => {
      await expect(f.contents).toMatchFileSnapshot(join(here, '__snapshots__/bookings', `${f.path}.snap`));
    });
  }
});

describe('output', () => {
  it('is deterministic: same spec, same bytes', () => {
    const a = generateBackend(fixture());
    const b = generateBackend(JSON.parse(JSON.stringify(fixture())) as AppSpec);
    expect(b).toEqual(a);
  });

  it('is pretty: 2-space indent, single quotes, no tabs, no trailing spaces, one final newline', () => {
    for (const f of generateBackend(fixture())) {
      expect(f.contents.endsWith('\n') && !f.contents.endsWith('\n\n'), f.path).toBe(true);
      for (const [i, line] of f.contents.split('\n').entries()) {
        const where = `${f.path}:${i + 1}`;
        expect(line, where).not.toMatch(/\t|\s+$/);
        if (!/^\s+\*/.test(line)) expect((/^ */.exec(line)?.[0].length ?? 0) % 2, where).toBe(0); // JSDoc continuation lines aside
        expect(line.replace(/\/\/.*$/, ''), where).not.toContain('"');
      }
    }
  });

  it('each piece answers only its own call (null = app level, else per model)', () => {
    const spec = fixture();
    const booking = { name: 'Booking', spec: spec.models['Booking']! };
    for (const p of backendPieces) {
      if (p.name === 'backend') expect(p.generate(spec, booking)).toEqual([]);
      else expect(p.generate(spec, null)).toEqual([]);
    }
  });

  it('every FormRequest has before/handle/after huecos, well formed and in order', () => {
    const requests = generateBackend(fixture()).filter((f) => f.generator === 'request' && f.path.includes('/requests/'));
    expect(requests).toHaveLength(14);
    for (const f of requests) {
      const action = /\/(Index|Show|Store|Update|Destroy)/.exec(f.path)?.[1]?.toLowerCase() ?? '';
      const opens = [...f.contents.matchAll(/\/\/ @hueco (\S+)/g)].map((m) => m[1]);
      expect(opens, f.path).toEqual([`${action}.before`, `${action}.handle`, `${action}.after`]);
      expect(f.contents.match(/\/\/ @fin-hueco/g)?.length, f.path).toBe(3);
      // the handle hueco ships with a working default
      expect(/@hueco \w+\.handle\n([\s\S]*?)\/\/ @fin-hueco/.exec(f.contents)?.[1]?.trim().length ?? 0, f.path).toBeGreaterThan(0);
    }
  });

  it('authorize() is one line and goes through the gate unless the action is public', () => {
    const spec = fixture();
    for (const f of generateBackend(spec).filter((x) => x.path.includes('/requests/'))) {
      const body = /authorize\([^)]*\)[^{]*\{\n([\s\S]*?)\n {2}\}/.exec(f.contents)?.[1] ?? '';
      expect(body.split('\n'), f.path).toHaveLength(1);
      const isPublicDiningTable = /dining-table\/(Index|Show)DiningTable/.test(f.path);
      expect(body.trim(), f.path).toMatch(isPublicDiningTable ? /^return true; \/\/ public/ : /^return (allows|authorizeRecord)\(ctx, '/);
    }
  });
});

const base1 = (): AppSpec => ({ app: 'x', models: { Note: { fields: { title: 'string' }, policy: { owner: 'user_id' }, searchable: ['title'] } } });

describe('security rules in the generated code', () => {
  it('the owner column is never fillable nor in the rules; it comes from the session', () => {
    const spec = fixture();
    expect(file(spec, 'app/models/Booking.ts')).toContain("fillable: readonly string[] = ['customer_id', 'date', 'party_size', 'total', 'status', 'notes']");
    for (const a of ['Store', 'Update']) expect(file(spec, `app/http/requests/booking/${a}BookingRequest.ts`)).not.toMatch(/^\s+user_id:/m);
    expect(file(spec, 'app/http/requests/booking/StoreBookingRequest.ts')).toContain('user_id: userOf(ctx).id');
  });

  it('declaring the owner column as a field is refused', () => {
    const spec = fixture();
    const bad: AppSpec = { ...spec, models: { X: { fields: { user_id: 'integer' }, policy: { owner: 'user_id' } } } };
    expect(() => generateBackend(bad)).toThrow(ModelSpecError);
  });

  it('owned queries are scoped by the owner, and row actions 404 through the gate (hide)', () => {
    const spec = fixture();
    expect(file(spec, 'app/http/requests/booking/IndexBookingRequest.ts')).toContain(".ownedBy('user_id', user.id)");
    expect(file(spec, 'app/http/requests/booking/UpdateBookingRequest.ts')).toContain(".where('id', current.id).ownedBy('user_id', user.id).update(");
    expect(file(spec, 'app/http/requests/booking/DestroyBookingRequest.ts')).toContain(".ownedBy('user_id', user.id).update({ deleted_at: now(ctx) })");
    const support = file(spec, 'app/http/support.ts');
    expect(support).toContain('{ hide: true }');
    expect(support).toContain("throw new AppError('not_found')");
  });

  it('?q= searches every searchable field in ONE group, inside the owner scope (SEC-004)', () => {
    const index = file(fixture(), 'app/http/requests/customer/IndexCustomerRequest.ts');
    expect(index).toContain("let query = Customer.query<CustomerAttrs>(db).ownedBy('user_id', user.id);");
    expect(index).toContain("if (search !== null) query = query.where((g) => g.where('name', 'like', search).orWhere('email', 'like', search));");
    for (const f of generateBackend(fixture()).filter((x) => x.path.includes('/requests/'))) {
      // the only orWhere is inside the group; the owner filter is never a plain where
      expect(f.contents.replace(/where\(\(g\) => [^;]*\)\);/g, ''), f.path).not.toMatch(/orWhere/);
      expect(f.contents, f.path).not.toMatch(/\.where\('user_id', user\.id\)/);
    }
    const single = file(base1(), 'app/http/requests/note/IndexNoteRequest.ts');
    expect(single).toContain("if (search !== null) query = query.where('title', 'like', search);");
    expect(file(fixture(), 'tests/customer.test.ts')).toContain("?q= searches name, email and never returns another user");
  });

  it('a foreign key to an owned model must belong to the same user (no IDOR through the FK)', () => {
    const spec = fixture();
    expect(file(spec, 'app/http/requests/booking/StoreBookingRequest.ts')).toContain("ownedBy(ctx, 'customers', 'user_id')");
    expect(file(spec, 'tests/booking.test.ts')).toContain('customer_id must be a Customer of the same user');
  });

  it('a foreign key to a model without owner uses exists', () => {
    const spec: AppSpec = {
      app: 'x',
      models: { Category: { fields: { name: 'string' } }, Product: { fields: { name: 'string' }, belongs_to: ['Category'], policy: { owner: 'user_id' } } },
    };
    expect(file(spec, 'app/http/requests/product/StoreProductRequest.ts')).toContain("category_id: 'required|integer|exists:categories,id'");
  });

  it('policies deny by default: an action nobody is granted is not listed', () => {
    const spec: AppSpec = { app: 'x', models: { Note: { fields: { text: 'text' }, policy: { public: ['index'] } } } };
    const policy = file(spec, 'app/policies/NotePolicy.ts');
    expect(policy).toContain('index: () => true, // public');
    for (const a of ['show', 'store', 'update', 'destroy']) {
      expect(policy).toContain(`// ${a}: not granted by app.json, so it is denied.`);
      expect(policy).not.toMatch(new RegExp(`^\\s+${a}:`, 'm'));
    }
    expect(file(spec, 'tests/note.test.ts')).toContain('actions app.json does not grant are denied');
  });

  it('a model with no policy at all grants nothing', () => {
    const spec: AppSpec = { app: 'x', models: { Log: { fields: { line: 'text' } } } };
    expect(file(spec, 'app/policies/LogPolicy.ts')).not.toMatch(/^\s+(index|show|store|update|destroy):/m);
  });

  it('scopes are checked in the policy, and the token test expects 403', () => {
    const spec = fixture();
    expect(file(spec, 'app/policies/DiningTablePolicy.ts')).toContain("store: (user) => hasScope(user, 'dining_tables:write')");
    expect(file(spec, 'tests/dining-table.test.ts')).toContain("const allowed = await tokenFor(t, alice, ['dining_tables:write']);");
    expect(file(spec, 'tests/dining-table.test.ts')).toContain("const without = await tokenFor(t, alice, ['dining_tables:read']);");
  });

  it('routes put every non-public action behind auth', () => {
    const routes = file(fixture(), 'app/routes/dining-table.ts');
    expect(routes).toContain("router.group({ prefix: '/api' }, (r) => {\n    r.resource('dining-tables', { index: IndexDiningTableRequest, show: ShowDiningTableRequest });");
    // A scoped action also names its scope on the route (P26-22-F2): a key only enters such a route.
    expect(routes).toContain("middleware: ['auth', 'scope:dining_tables:write'] }, (r) => {\n    r.resource('dining-tables', { store: StoreDiningTableRequest, update: UpdateDiningTableRequest });");
    expect(file(fixture(), 'app/routes/booking.ts')).not.toContain("prefix: '/api' }");
  });

  it('generated tests cover guest 401, happy path, 422, and another user 404', () => {
    const t = file(fixture(), 'tests/booking.test.ts');
    for (const s of ['a guest gets 401', 'signed-in happy path', 'invalid input gets 422', 'another user gets 404', 'comes from the session']) expect(t).toContain(s);
  });

  it('identifiers in the raw SQL of ownedBy are checked', () => {
    expect(file(fixture(), 'app/http/support.ts')).toContain('${ident(table)} where id = ? and ${ident(ownerColumn)} = ?');
  });
});

describe('events', () => {
  it('emit after success only for declared actions', () => {
    const spec = fixture();
    expect(file(spec, 'app/http/requests/booking/StoreBookingRequest.ts')).toMatch(/@hueco store\.after\n\s+\/\/ @fin-hueco\n\s+await emit\(ctx, 'booking\.created', result\);\n\s+return result;/);
    expect(file(spec, 'app/http/requests/booking/ShowBookingRequest.ts')).not.toContain('emit');
    expect(file(spec, 'app/http/requests/customer/StoreCustomerRequest.ts')).not.toContain('emit');
  });
});

describe('fields', () => {
  it('parses types and modifiers', () => {
    expect(parseField('M', 'a', 'string|max:120|nullable|unique')).toMatchObject({ type: 'string', max: 120, nullable: true, unique: true });
    expect(parseField('M', 'b', 'enum:a, b ,c')).toMatchObject({ type: 'enum', values: ['a', 'b', 'c'] });
    expect(parseField('M', 'c', 'boolean|default:true')).toMatchObject({ default: true });
    expect(parseField('M', 'd', 'integer|min:1|starts_with:x')).toMatchObject({ min: 1, rules: ['starts_with:x'] });
  });
  it('says what is wrong, with the path', () => {
    expect(() => parseField('M', 'a', 'decimal')).toThrow(new FieldSpecError('M', 'a', 'unknown type "decimal"'));
    expect(() => parseField('M', 'a', 'enum')).toThrow(FieldSpecError);
    expect(() => parseField('M', 'a', 'string|max:lots')).toThrow(/models\.M\.fields\.a: max must be a number/);
  });
  it('money is an integer money() column and a money rule', () => {
    const spec = fixture();
    expect(file(spec, 'database/migrations/2026_01_01_100002_create_bookings.ts')).toContain("t.money('total');");
    expect(file(spec, 'app/http/requests/booking/StoreBookingRequest.ts')).toContain("total: 'required|money',");
  });
  it('a field with a default may be left out on store', () => {
    expect(file(fixture(), 'app/http/requests/dining-table/StoreDiningTableRequest.ts')).toContain("active: 'sometimes|required|boolean',");
  });
});

describe('naming and order', () => {
  it('plurals follow the first locale', () => {
    expect(['reserva', 'cliente', 'profesional', 'luz', 'lunes'].map((w) => pluralWord(w, 'es'))).toEqual(['reservas', 'clientes', 'profesionales', 'luces', 'lunes']);
    expect(['booking', 'category', 'box', 'day'].map((w) => pluralWord(w, 'en'))).toEqual(['bookings', 'categories', 'boxes', 'days']);
    expect(tableName('ServicioExtra', 'es')).toBe('servicio_extras');
    expect(resourceName('ServicioExtra', 'es')).toBe('servicio-extras');
  });
  it('migrations run parents first', () => {
    const spec: AppSpec = { app: 'x', models: { B: { fields: {}, belongs_to: ['A'] }, A: { fields: {} } } };
    expect(migrationOrder(spec).map((m) => m.name)).toEqual(['A', 'B']);
    expect(Object.keys(Object.fromEntries(byPath(spec))).filter((p) => p.startsWith('database/migrations/2'))).toEqual([
      'database/migrations/2026_01_01_100001_create_as.ts',
      'database/migrations/2026_01_01_100002_create_bs.ts',
    ]);
  });
  it('refuses unknown relations and circular belongs_to', () => {
    expect(() => modelInfo({ app: 'x', models: { A: { fields: {}, belongs_to: ['Nope'] } } }, 'A', { fields: {}, belongs_to: ['Nope'] })).toThrow(ModelSpecError);
    const circular: AppSpec = { app: 'x', models: { A: { fields: {}, belongs_to: ['B'] }, B: { fields: {}, belongs_to: ['A'] } } };
    expect(() => migrationOrder(circular)).toThrow(/circular/);
  });
  it('belongs_to User points at the auth users table', () => {
    const spec: AppSpec = { app: 'x', models: { Profile: { fields: { bio: 'text' }, belongs_to: ['User'] } } };
    expect(file(spec, 'database/migrations/2026_01_01_100001_create_profiles.ts')).toContain("t.foreignId('user_id').constrained('users').index();");
  });
});

describe('SEC-009: names that reach code, SQL or paths are refused by the pieces themselves', () => {
  const base = (models: AppSpec['models']): AppSpec => ({ app: 'x', models });
  const owned = { fields: { title: 'string' }, policy: { owner: 'user_id' } } as const;

  it.each([
    'X {} ; globalThis.pwned = 1; export class Y',
    "X'); globalThis.pwned = 1; ('",
    '../../../../tmp/Pwned',
    'Note/../../Escape',
    'Note\nglobalThis.pwned = 1',
    'note',
    '',
  ])('model name %j', (name) => {
    const spec = base({ [name]: owned });
    for (const p of backendPieces) {
      // Each piece either refuses or emits nothing: the app-level piece reads every model on
      // `null`; per-model pieces read the model they are given.
      if (p.name === 'backend') {
        expect(() => p.generate(spec, null)).toThrow(ModelSpecError);
        expect(p.generate(spec, { name, spec: owned })).toEqual([]);
      } else {
        expect(p.generate(spec, null)).toEqual([]);
        expect(() => p.generate(spec, { name, spec: owned })).toThrow(ModelSpecError);
      }
    }
  });

  it('a model passed to a piece must belong to the app', () => {
    expect(() => backendPieces[0]!.generate(base({ Note: owned }), { name: 'Other', spec: owned })).toThrow(/not a model of this app/);
  });

  it.each<[string, AppSpec['models']]>([
    ['field', { Note: { fields: { "title'); x('": 'string' } } }],
    ['field (upper case)', { Note: { fields: { Title: 'string' } } }],
    ['reserved column', { Note: { fields: { created_at: 'datetime' } } }],
    ['FK declared as field', { Cat: { fields: {} }, Note: { fields: { cat_id: 'integer' }, belongs_to: ['Cat'] } }],
    ['owner', { Note: { fields: {}, policy: { owner: 'user_id; drop table users' } } }],
    ['searchable', { Note: { fields: { title: 'string' }, searchable: ['title) or 1=1 --'] } }],
    ['relation', { Note: { fields: {}, belongs_to: ['../User'] } }],
    ['event', { Note: { fields: {}, events: { store: "x'); globalThis.pwned = 1; ('" } } }],
    ['scope', { Note: { fields: {}, policy: { scopes: { store: "a'b" } } } }],
    ['action', { Note: { fields: {}, policy: { public: ['index', 'constructor' as never] } } }],
    ['enum value', { Note: { fields: { status: "enum:a,b');x('" } } }],
  ])('a hostile %s is refused with its path', (_what, models) => {
    expect(() => generateBackend(base(models))).toThrow(ModelSpecError);
  });

  it('every generated path stays inside the app', () => {
    for (const f of generateBackend(fixture())) {
      expect(f.path.startsWith('/') || f.path.split('/').includes('..') || f.path.includes('\\'), f.path).toBe(false);
    }
  });
});

// FRAMEWORK-ISSUES of the first app (real estate): #3 plural, #4 on_delete, #5 readonly, #6 contact.
describe('app.json plural, on_delete, readonly and contact', () => {
  const spec: AppSpec = {
    app: 'inmo',
    locales: ['es', 'en'],
    models: {
      Property: { plural: 'properties', fields: { title: 'string' }, has_many: ['Lead', 'Photo'], policy: { owner: 'user_id' } },
      Lead: {
        plural: 'leads',
        fields: { name: 'string', email: 'email|nullable', phone: 'phone', source: 'string|readonly|nullable' },
        belongs_to: ['Property'],
        on_delete: { Property: 'cascade' },
        contact: { name: 'name', email: 'email', phone: 'phone' },
        events: { store: 'lead.created', destroy: 'lead.deleted' },
        policy: { owner: 'user_id' },
      },
      Photo: { fields: { r2_key: 'string|hidden|readonly|default:x' }, belongs_to: ['Property'], policy: { owner: 'user_id' } },
    },
  };

  it('plural names the table, the route and the has_many relation', () => {
    const m = modelInfo(spec, 'Lead', spec.models['Lead']!);
    expect([m.table, m.resource]).toEqual(['leads', 'leads']);
    expect(modelInfo(spec, 'Property', spec.models['Property']!).hasMany.map((r) => r.name)).toContain('leads');
    expect(tableName('Lead', 'es')).toBe('leades'); // the rule alone
    expect(resourceName('Lead', 'es', 'leads')).toBe('leads');
  });

  it('on_delete cascade puts cascadeOnDelete on that foreign key only', () => {
    const files = byPath(spec);
    const lead = [...files].find(([p]) => p.includes('create_leads'))?.[1] ?? '';
    const photo = [...files].find(([p]) => p.includes('create_photos'))?.[1] ?? '';
    expect(lead).toContain("t.foreignId('property_id').constrained('properties').cascadeOnDelete().index();");
    expect(photo).toContain("t.foreignId('property_id').constrained('properties').index();");
  });

  it('a readonly field is not fillable, not in the rules, not in the generated payloads', () => {
    const m = modelInfo(spec, 'Photo', spec.models['Photo']!);
    expect(m.fillable).not.toContain('r2_key');
    expect(m.readonly).toEqual(['r2_key']);
    expect(file(spec, 'app/http/requests/photo/UpdatePhotoRequest.ts')).not.toContain('r2_key');
    expect(file(spec, 'app/http/requests/photo/StorePhotoRequest.ts')).not.toContain('r2_key');
    expect(file(spec, 'tests/photo.test.ts')).not.toContain('r2_key');
  });

  it('a readonly field store cannot fill must be nullable or have a default', () => {
    const bad: AppSpec = { app: 'x', models: { Photo: { fields: { r2_key: 'string|readonly' } } } };
    const res = parseSpec(bad);
    expect(res.ok).toBe(false);
    expect(res.ok ? '' : res.error.message).toContain('models.Photo.fields.r2_key');
    expect(parseSpec({ app: 'x', models: { Photo: { fields: { r2_key: 'string|readonly' }, actions: ['index'] } } }).ok).toBe(true);
  });

  it('events carry the contact from the fields app.json names', () => {
    const store = file(spec, 'app/http/requests/lead/StoreLeadRequest.ts');
    expect(store).toContain("await emit(ctx, 'lead.created', result, contactOf(result, { name: 'name', email: 'email', phone: 'phone' }));");
    expect(file(spec, 'app/http/requests/lead/DestroyLeadRequest.ts')).toContain("contactOf(current, { name: 'name'");
  });

  it('the spec refuses an on_delete parent outside belongs_to, an unknown contact field and a bad plural', () => {
    const res = parseSpec({
      app: 'x',
      models: {
        A: { fields: { n: 'string' } },
        B: { fields: { n: 'string' }, plural: 'Bs!', on_delete: { A: 'cascade' }, contact: { name: 'nope' } },
      },
    });
    expect(res.ok).toBe(false);
    const msg = res.ok ? '' : res.error.message;
    expect(msg).toContain('models.B.plural');
    expect(msg).toContain('models.B.on_delete.A');
    expect(msg).toContain('models.B.contact.name');
  });
});

describe('the contract test checks the bucket only when app.json declares storage (0.2.9)', () => {
  it('declares PUBLIC and the storage case with it; nothing of the sort without it', async () => {
    const { actionsContractTest } = await import('./actions.js');
    const base = { app: 'shop', models: {} } as unknown as AppSpec;
    const without = actionsContractTest(base).contents;
    expect(without).not.toContain('appStorageProvider');
    const withList = actionsContractTest({ ...base, storage: { public: ['site/', 'variants/media/'] } } as AppSpec).contents;
    expect(withList).toContain("const PUBLIC: readonly string[] = ['site/', 'variants/media/'];");
    expect(withList).toContain("import { appStorageProvider } from '../app/providers/StorageServiceProvider.js';");
    expect(withList).toContain('the bucket serves to anyone only the prefixes of app.json storage.public (0.2.9)');
  });
});
