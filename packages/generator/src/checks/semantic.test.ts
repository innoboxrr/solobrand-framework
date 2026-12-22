/** P24-180: the security of routes, requests and models, checked on the code (it holds once a file is adopted). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec, Manifest } from '../contracts.js';
import { MANIFEST_PATH } from '../contracts.js';
import { generate } from '../engine/index.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest, serializeManifest } from '../manifest/manifest.js';
import { verify } from './checks.js';
import { isProtectedPath } from '../ownership/ownership.js';
import { ACTIONS_BASELINE_PATH, checkSemantics } from './semantic.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const spec = JSON.parse(readFileSync(join(here, '../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;

const TEMPLATE_KERNEL = readFileSync(new URL('../../../../templates/app/app/kernel.ts', import.meta.url), 'utf8');
const TEMPLATE_WORKER = readFileSync(new URL('../../../../templates/app/src/worker.ts', import.meta.url), 'utf8');

async function app() {
  const fs = memoryFileSystem();
  await generate(spec, fs, { root: '' });
  // sb new's kernel: it mounts `appRoutes`, which the contract test mounts too (0.2.7).
  fs.files.set('app/kernel.ts', TEMPLATE_KERNEL);
  // sb new's worker: its fetch only delegates to the kernel (0.2.8).
  fs.files.set('src/worker.ts', TEMPLATE_WORKER);
  const manifest = parseManifest(fs.files.get(MANIFEST_PATH) ?? null) as Manifest;
  return { fs, manifest };
}

const adopt = (m: Manifest, path: string): Manifest => {
  const e = m.files[path];
  if (e === undefined) throw new Error(`no ${path}`);
  return { ...m, files: { ...m.files, [path]: { ...e, kind: 'adopted', base: 'b'.repeat(64) } } };
};

const kinds = (fs: readonly { kind: string; path: string; advisory?: true }[]) => fs.map((f) => [f.kind, f.path, f.advisory === true ? 'advisory' : 'error']);

describe('semantic checks', () => {
  it('the generated app has none', async () => {
    const { fs, manifest } = await app();
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([]);
  });

  it('a route taken out of auth: an error in an adopted file, advisory in the app’s own; app.json public opens a hand route', async () => {
    const { fs, manifest } = await app();
    const path = 'app/routes/booking.ts';
    const text = fs.files.get(path) ?? '';
    const open = text.replace(", middleware: ['auth']", '');
    expect(open).not.toBe(text);
    fs.files.set(path, open);
    expect(kinds(await checkSemantics(fs, '', spec, adopt(manifest, path)))).toEqual([['route_unauthenticated', path, 'error']]);
    expect(kinds(await checkSemantics(fs, '', spec, manifest))).toEqual([['route_unauthenticated', path, 'advisory']]);
    // A route added to the adopted file outside auth is reported unless app.json lists it public.
    fs.files.set(path, text.replace('export function bookingRoutes(router: Router): void {\n', "export function bookingRoutes(router: Router): void {\n  router.post('/api/hooks/pay', pay);\n  router.group({ prefix: '/api/hooks' }, (r) => r.post('/mail', mail));\n"));
    expect(await checkSemantics(fs, '', spec, adopt(manifest, path))).toMatchObject([
      { kind: 'route_unauthenticated', path, line: 10, messageKey: 'generator.finding.route_not_public', params: { route: 'POST /api/hooks/pay' } },
      { kind: 'write_route_not_action', path, line: 10, params: { route: 'POST /api/hooks/pay' } },
      { kind: 'route_unauthenticated', path, line: 11, params: { route: 'POST /api/hooks/mail' } },
      { kind: 'write_route_not_action', path, line: 11, params: { route: 'POST /api/hooks/mail' } },
    ]);
    const declared = { ...spec, public: { routes: ['POST /api/hooks/pay', 'POST /api/hooks/mail'] }, actions_exempt: { 'POST /api/hooks/pay': 'the provider calls it, signed', 'POST /api/hooks/mail': 'the mail provider calls it' } };
    expect(await checkSemantics(fs, '', declared, adopt(manifest, path))).toEqual([]);
    // The app's own hand routes and requests of no model: not judged, unless --strict.
    fs.files.set(path, text);
    fs.files.set('app/routes/hooks.ts', "export function hooks(r: any) {\n  r.post('/api/hooks/pay', pay);\n  r.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (g: any) => g.get('/addresses', list));\n}\n");
    fs.files.set('app/http/requests/public/StorePublicContactRequest.ts', 'export class StorePublicContactRequest extends FormRequest {\n  override authorize(): boolean {\n    return true;\n  }\n}\n');
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([]);
  });

  it('M8: under --strict every route that writes is an action, exempt with a reason, or in the baseline (which only shrinks)', async () => {
    const { fs, manifest } = await app();
    // The generated app passes: the CRUD (`resource` with its generated requests) and screenAction routes are actions.
    expect(await checkSemantics(fs, '', spec, manifest, { strict: true })).toEqual([]);
    const api =
      "// @a-mano\nimport { screenAction } from '@solobrand/actions';\nexport function api(r: any) {\n  r.group({ prefix: '/api', middleware: ['auth'] }, (g: any) => {\n    g.post('/reports/rebuild', rebuild);\n    g.delete('/cache', clear);\n    g.get('/reports', list);\n    g.post('/bookings/:id/remind', screenAction(RemindAction));\n  });\n}\n";
    fs.files.set('app/routes/api.ts', api);
    expect(await checkSemantics(fs, '', spec, manifest, { strict: true })).toMatchObject([
      { kind: 'write_route_not_action', path: 'app/routes/api.ts', line: 5, params: { route: 'POST /api/reports/rebuild' } },
      { kind: 'write_route_not_action', path: 'app/routes/api.ts', line: 6, params: { route: 'DELETE /api/cache' } },
    ]);
    // Not --strict: the app's own code is not judged.
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([]);
    // Exempt with a reason, or listed in the baseline of an app that predates actions.
    expect(await checkSemantics(fs, '', { ...spec, actions_exempt: { 'DELETE /api/cache': 'operations only' } }, manifest, { strict: true })).toMatchObject([{ params: { route: 'POST /api/reports/rebuild' } }]);
    fs.files.set('.solobrand/actions-baseline.json', JSON.stringify({ version: 1, routes: ['POST /api/reports/rebuild', 'DELETE /api/cache'] }));
    expect(await checkSemantics(fs, '', spec, manifest, { strict: true })).toEqual([]);
    // A new write route is not in the baseline: the lock fails as soon as the debt grows.
    fs.files.set('app/routes/api.ts', api.replace("g.get('/reports', list);", "g.get('/reports', list);\n    g.patch('/reports/:id', touch);"));
    expect(await checkSemantics(fs, '', spec, manifest, { strict: true })).toMatchObject([{ kind: 'write_route_not_action', params: { route: 'PATCH /api/reports/:id' } }]);
    // A baseline entry whose route is gone is reported (it would reopen that route).
    fs.files.set('app/routes/api.ts', api.replace("    g.delete('/cache', clear);\n", ''));
    expect(await checkSemantics(fs, '', spec, manifest, { strict: true })).toMatchObject([{ kind: 'write_route_not_action', path: '.solobrand/actions-baseline.json', advisory: true, messageKey: 'generator.finding.baseline_stale', params: { route: 'DELETE /api/cache' } }]);
    // A malformed baseline counts as none (fails closed).
    fs.files.set('app/routes/api.ts', api);
    fs.files.set('.solobrand/actions-baseline.json', '{ nope');
    expect((await checkSemantics(fs, '', spec, manifest, { strict: true })).length).toBe(2);
  });

  it('M8 (SB·6b): the baseline is protected; the lock cannot be opened by a name, a computed path or a hand resource', async () => {
    expect(isProtectedPath('.solobrand/actions-baseline.json')).toBe(true);
    const { fs, manifest } = await app();
    const judge = async (body: string) => {
      fs.files.set('app/routes/api.ts', body);
      return (await checkSemantics(fs, '', spec, manifest, { strict: true })).map((f) => f.messageKey);
    };
    // A local screenAction is not the framework's.
    expect(await judge("const screenAction = (h: any) => h;\nexport function api(r: any) {\n  r.group({ middleware: ['auth'] }, (g: any) => g.post('/api/x', screenAction(h)));\n}\n")).toEqual(['generator.finding.write_route_not_action']);
    // Imported, or through a namespace import, it is.
    expect(await judge("import { screenAction as act } from '@solobrand/actions';\nexport function api(r: any) {\n  r.group({ middleware: ['auth'] }, (g: any) => g.post('/api/x', act(h)));\n}\n")).toEqual([]);
    expect(await judge("import * as A from '@solobrand/actions';\nexport function api(r: any) {\n  r.group({ middleware: ['auth'] }, (g: any) => g.post('/api/x', A.screenAction(h)));\n}\n")).toEqual([]);
    // A path or verb the check cannot read is refused, and cannot be exempted.
    const exemptAll = { ...spec, actions_exempt: { 'POST /api/x': 'tried' } };
    for (const body of [
      "const P = '/api/x';\nexport function api(r: any) {\n  r.group({ middleware: ['auth'] }, (g: any) => g.post(P, h));\n}\n",
      "export function api(r: any, id: string) {\n  r.group({ middleware: ['auth'] }, (g: any) => g.post(`/api/${id}`, h));\n}\n",
      "export function api(r: any) {\n  r.group({ middleware: ['auth'] }, (g: any) => g['post']('/api/x', h));\n}\n",
      "export function api(r: any, verb: string) {\n  r.group({ middleware: ['auth'] }, (g: any) => g[verb]('/api/x', h));\n}\n",
    ]) {
      fs.files.set('app/routes/api.ts', body);
      // …and its exemption names no route the app registers: stale (0.2.8).
      expect((await checkSemantics(fs, '', exemptAll, manifest, { strict: true })).map((f) => f.messageKey), body).toEqual(['generator.finding.write_route_dynamic', 'generator.finding.exempt_stale']);
    }
    // A hand `resource` whose writes are not the generated requests of a model that declares them.
    expect(await judge("export function api(r: any) {\n  r.group({ prefix: '/api', middleware: ['auth'] }, (g: any) => g.resource('bookings', { index: IndexBookingRequest, store: MyStore }));\n}\n")).toEqual(['generator.finding.write_route_not_action']);
    expect(await judge("import { StoreBookingRequest } from '../http/requests/booking/StoreBookingRequest.js';\nexport function api(r: any) {\n  r.group({ prefix: '/api', middleware: ['auth'] }, (g: any) => g.resource('bookings', { store: StoreBookingRequest }));\n}\n")).toEqual([]);
    expect(await judge("import { StoreBookingRequest } from './mine.js';\nexport function api(r: any) {\n  r.group({ prefix: '/api', middleware: ['auth'] }, (g: any) => g.resource('bookings', { store: StoreBookingRequest }));\n}\n")).toEqual(['generator.finding.write_route_not_action']);
    // A module that only ends like the generated one, elsewhere: no (SB·6b).
    expect(await judge("import { StoreBookingRequest } from '../../vendor/http/requests/booking/StoreBookingRequest.js';\nexport function api(r: any) {\n  r.group({ prefix: '/api', middleware: ['auth'] }, (g: any) => g.resource('bookings', { store: StoreBookingRequest }));\n}\n")).toEqual(['generator.finding.write_route_not_action']);
    // dining_tables declares no destroy: a destroy there is not an action.
    expect(await judge("import { UpdateDiningTableRequest } from '../http/requests/dining-table/UpdateDiningTableRequest.js';\nexport function api(r: any) {\n  r.group({ prefix: '/api', middleware: ['auth'] }, (g: any) => g.resource('dining-tables', { destroy: UpdateDiningTableRequest }));\n}\n")).toEqual(['generator.finding.write_route_not_action']);
  });

  it('M8 + plugins: under --strict the write routes a plugin registers are locked too (only in routes/publicRoutes), and the baseline holds them', async () => {
    const { fs, manifest } = await app();
    const plugin = (routes: string, rest = '') => `export default {\n  routes: ${routes},\n};\n${rest}`;
    const judge = async (body: string, s: AppSpec = spec) => {
      fs.files.set('plugins/acme.orders/app/index.ts', body);
      return (await checkSemantics(fs, '', s, manifest, { strict: true })).filter((f) => f.path.startsWith('plugins/')).map((f) => [f.messageKey, f.params?.['route'] ?? f.params?.['method']]);
    };
    const groups = "(router: any) => {\n    router.group({ prefix: '/api/buyer/orders' }, (r: any) => {\n      r.get('/', list);\n      r.post('/', place);\n      r.post('/:id/pay', pay);\n    });\n  }";
    // The same route the runtime mounts (createRouter joins prefix + '/' as the prefix itself).
    expect(await judge(plugin(groups))).toEqual([
      ['generator.finding.write_route_not_action', 'POST /api/buyer/orders'],
      ['generator.finding.write_route_not_action', 'POST /api/buyer/orders/:id/pay'],
    ]);
    // Outside routes/publicRoutes a plugin's `.put(key, …)` is storage, not a route.
    expect(await judge(plugin("(router: any) => {\n    router.get('/api/x', h);\n  }", "export async function up(ctx: any, n: string) {\n  await storageOf(ctx).put('pdf/' + n, bytes, {});\n}\n"))).toEqual([]);
    // The framework's screenAction is an action; the baseline and actions_exempt open it like an app route.
    expect(await judge(plugin("(router: any) => {\n    router.post('/api/x', screenAction(h));\n  }").replace('export default', "import { screenAction } from '@solobrand/actions';\nexport default"))).toEqual([]);
    fs.files.set(ACTIONS_BASELINE_PATH, JSON.stringify({ version: 1, routes: ['POST /api/buyer/orders', 'POST /api/buyer/orders/:id/pay'] }));
    expect(await judge(plugin(groups))).toEqual([]);
    fs.files.delete(ACTIONS_BASELINE_PATH);
    // What it cannot read is refused (and cannot be baselined): a routes function named elsewhere, a computed path.
    expect(await judge(plugin('apiRoutes'))).toEqual([['generator.finding.write_route_dynamic', 'routes']]);
    expect(await judge(plugin("(router: any, id: string) => {\n    router.post(`/api/${id}`, h);\n  }"))).toEqual([['generator.finding.write_route_dynamic', 'POST']]);
    // Without --strict a plugin is not judged; tests in a plugin are not either.
    fs.files.set('plugins/acme.orders/app/index.ts', plugin(groups));
    expect((await checkSemantics(fs, '', spec, manifest)).filter((f) => f.path.startsWith('plugins/'))).toEqual([]);
    fs.files.delete('plugins/acme.orders/app/index.ts');
    fs.files.set('plugins/acme.orders/app/index.test.ts', plugin(groups));
    expect((await checkSemantics(fs, '', spec, manifest, { strict: true })).filter((f) => f.path.startsWith('plugins/'))).toEqual([]);
  });

  it('--strict (SoloBrand’s push check): every file of app/ is judged, as errors; app.json `public` and the buyer middleware open it', async () => {
    const { fs, manifest } = await app();
    fs.files.set('app/routes/hooks.ts', "export function hooks(r: any) {\n  r.post('/api/hooks/pay', pay);\n  r.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (g: any) => g.get('/addresses', list));\n}\n");
    fs.files.set('app/http/requests/public/StorePublicContactRequest.ts', 'export class StorePublicContactRequest extends FormRequest {\n  override authorize(): boolean {\n    return true;\n  }\n}\n');
    const strict = await checkSemantics(fs, '', spec, manifest, { strict: true });
    expect(kinds(strict)).toEqual([
      ['route_unauthenticated', 'app/routes/hooks.ts', 'error'],
      ['write_route_not_action', 'app/routes/hooks.ts', 'error'],
      ['request_unauthorized', 'app/http/requests/public/StorePublicContactRequest.ts', 'error'],
    ]);
    expect(strict[2]?.messageKey).toBe('generator.finding.request_not_public');
    const declared = { ...spec, public: { routes: ['POST /api/hooks/pay'], requests: ['StorePublicContactRequest'] }, actions_exempt: { 'POST /api/hooks/pay': 'the provider calls it, signed' } };
    expect(await checkSemantics(fs, '', declared, manifest, { strict: true })).toEqual([]);
  });

  it('a request that authorizes everyone, or writes its raw input', async () => {
    const { fs, manifest } = await app();
    const path = 'app/http/requests/booking/StoreBookingRequest.ts';
    const text = fs.files.get(path) ?? '';
    const bad = text.replace("return allows(ctx, 'store', Booking);", 'return true;').replace('insert({ ...data,', 'insert({ ...input,');
    expect(bad).not.toBe(text);
    fs.files.set(path, bad);
    const r = await checkSemantics(fs, '', spec, adopt(manifest, path));
    expect(kinds(r)).toEqual([
      ['request_unauthorized', path, 'error'],
      ['mass_assignment', path, 'error'],
    ]);
    expect(r[0]?.message).toContain('StoreBookingRequest');
  });

  it('a model whose fillable lists its owner column', async () => {
    const { fs, manifest } = await app();
    const path = 'app/models/Booking.ts';
    fs.files.set(path, (fs.files.get(path) ?? '').replace("fillable: readonly string[] = ['customer_id',", "fillable: readonly string[] = ['user_id', 'customer_id',"));
    expect(kinds(await checkSemantics(fs, '', spec, manifest))).toEqual([['mass_assignment', path, 'advisory']]);
  });

  it('round-trips the manifest it was given (no write)', async () => {
    const { fs, manifest } = await app();
    const before = serializeManifest(manifest);
    await checkSemantics(fs, '', spec, manifest);
    expect(fs.files.get(MANIFEST_PATH)).toBe(before);
  });
});

describe('owner scoping (C3, C5, C6, C7)', () => {
  const edit = (fs: { files: Map<string, string> }, path: string, from: string, to: string): void => {
    const text = fs.files.get(path) ?? '';
    if (!text.includes(from)) throw new Error(`${path}: no ${from}`);
    fs.files.set(path, text.replace(from, to));
  };

  it('C3: a policy ability of an owned model that does not check the owner', async () => {
    const { fs, manifest } = await app();
    const path = 'app/policies/BookingPolicy.ts';
    edit(fs, path, 'show: (user, row) => owns(user, row),', 'show: () => true,');
    expect(await checkSemantics(fs, '', spec, adopt(manifest, path))).toMatchObject([{ kind: 'policy_permissive', path, params: { model: 'Booking', ability: 'show', column: 'user_id' } }]);
  });

  it('C5: a key to an owned model validated without ownedBy', async () => {
    const { fs, manifest } = await app();
    const path = 'app/http/requests/booking/StoreBookingRequest.ts';
    edit(fs, path, "customer_id: ['required', 'integer', ownedBy(ctx, 'customers', 'user_id')],", "customer_id: ['required', 'integer'],");
    expect(await checkSemantics(fs, '', spec, adopt(manifest, path))).toMatchObject([{ kind: 'fk_unscoped', path, params: { key: 'customer_id', model: 'Customer' } }]);
  });

  it('C6: listing, updating or inserting outside the owner’s rows', async () => {
    const { fs, manifest } = await app();
    const index = 'app/http/requests/booking/IndexBookingRequest.ts';
    const update = 'app/http/requests/booking/UpdateBookingRequest.ts';
    const store = 'app/http/requests/booking/StoreBookingRequest.ts';
    edit(fs, index, ".ownedBy('user_id', user.id);", ';');
    edit(fs, update, ".where('id', current.id).ownedBy('user_id', user.id).update(", ".where('id', current.id).update(");
    edit(fs, store, 'insert({ ...data, user_id: userOf(ctx).id,', 'insert({ ...data,');
    const m = adopt(adopt(adopt(manifest, index), update), store);
    expect(kinds(await checkSemantics(fs, '', spec, m)).sort()).toEqual([
      ['query_unscoped', index, 'error'],
      ['query_unscoped', store, 'error'],
      ['query_unscoped', update, 'error'],
    ]);
  });

  it('C7: an adopted test file that lost a generated security test', async () => {
    const { fs, manifest } = await app();
    const path = 'tests/booking.test.ts';
    fs.files.set('app.json', JSON.stringify(spec));
    edit(fs, path, "it('another user gets 404 and never sees the row'", "it.skip('maybe later'");
    fs.files.set(MANIFEST_PATH, serializeManifest(adopt(manifest, path)));
    const found = (await verify(fs, '')).filter((f) => f.kind === 'security_tests_missing');
    expect(found).toMatchObject([{ path, params: { tests: 'another user gets 404 and never sees the row' } }]);
  });
});

describe('the gate in authorize (record actions)', () => {
  it('an owned record action whose authorize does not call authorizeRecord, or a model action without the gate', async () => {
    const { fs, manifest } = await app();
    const show = 'app/http/requests/booking/ShowBookingRequest.ts';
    const store = 'app/http/requests/booking/StoreBookingRequest.ts';
    fs.files.set(show, (fs.files.get(show) ?? '').replace("return authorizeRecord(ctx, 'show', Booking);", 'return ctx.user !== null;'));
    fs.files.set(store, (fs.files.get(store) ?? '').replace("return allows(ctx, 'store', Booking);", 'return Promise.resolve(ctx.user !== null);'));
    const r = await checkSemantics(fs, '', spec, adopt(adopt(manifest, show), store));
    expect(r.map((f) => [f.kind, f.path, f.messageKey])).toEqual([
      ['request_unauthorized', show, 'generator.finding.record_ungated'],
      ['request_unauthorized', store, 'generator.finding.request_ungated'],
    ]);
  });
});

describe('verify: an action whose code was set aside (P6, 7.28)', () => {
  it('after app.json loses an action that had code, the regenerated app does not look green', async () => {
    const fs = memoryFileSystem();
    fs.files.set('app.json', JSON.stringify(spec));
    await generate(spec, fs, { root: '' });
    const file = 'app/actions/bookings/ConfirmBookingAction.ts';
    const text = fs.files.get(file) ?? '';
    fs.files.set(file, text.replace(/(\/\/ @hueco bookings\.confirm_booking\.handle\n)[\s\S]*?(\n\s*\/\/ @fin-hueco)/, "$1    return { status: 'confirmed' };$2"));
    const { 'bookings.confirm_booking': _gone, ...rest } = spec.actions ?? {};
    const without = { ...spec, actions: rest } as AppSpec;
    fs.files.set('app.json', JSON.stringify(without));
    await generate(without, fs, { root: '' });
    const orphaned = [...fs.files.keys()].filter((p) => p.startsWith('.solobrand/orphans/app/actions/'));
    expect(orphaned.length).toBeGreaterThan(0);
    const found = (await verify(fs, '')).filter((f) => f.messageKey === 'generator.finding.orphaned_action');
    expect(found.map((f) => f.path).sort()).toEqual(orphaned.filter((p) => p.endsWith('.txt')).sort());
  });
});

describe('--strict: the whole API the kernel mounts is locked (0.2.7, found by 7.19 in sb-app-1)', () => {
  const strict = async (fs: Awaited<ReturnType<typeof app>>['fs'], manifest: Manifest, s: AppSpec = spec) =>
    (await checkSemantics(fs, '', s, manifest, { strict: true })).map((f) => [f.messageKey, f.path, f.params?.['route'] ?? f.params?.['method'] ?? null]);

  it('a kernel that does not mount an exported appRoutes is refused, and so is a missing kernel', async () => {
    const { fs, manifest } = await app();
    const inline = TEMPLATE_KERNEL.replace('    routes: appRoutes,', '    routes: (router) => {\n      appRoutes(router);\n    },');
    expect(inline).not.toBe(TEMPLATE_KERNEL);
    fs.files.set('app/kernel.ts', inline);
    expect(await strict(fs, manifest)).toEqual([['generator.finding.routes_not_mounted', 'app/kernel.ts', null]]);
    fs.files.set('app/kernel.ts', TEMPLATE_KERNEL.replace('export function appRoutes', 'function appRoutes'));
    expect(await strict(fs, manifest)).toEqual([['generator.finding.routes_not_mounted', 'app/kernel.ts', null]]);
    fs.files.delete('app/kernel.ts');
    expect(await strict(fs, manifest)).toEqual([['generator.finding.routes_not_mounted', 'app/kernel.ts', null]]);
  });

  it("a business module's routes, a function that takes router: Router and a provider's registry.routes are locked like app/routes", async () => {
    const { fs, manifest } = await app();
    fs.files.set('app/store/index.ts', [
      "import { registerAppModule } from '../modules.js';",
      "import { importBatch, listProducts } from './handlers.js';",
      "const ENDPOINT = '/api/store/import';",
      'registerAppModule({',
      "  id: 'store',",
      '  routes(router) {',
      "    router.get('/api/store/products', listProducts);",
      "    router.post('/api/store/checkout', importBatch);",
      '    router.post(ENDPOINT, importBatch);',
      '  },',
      '});',
    ].join('\n'));
    fs.files.set('app/catalog/routes.ts', [
      "import type { Router } from '@solobrand/http';",
      "import { save } from './handlers.js';",
      'export function catalogRoutes(router: Router): void {',
      "  router.group({ prefix: '/api/catalog' }, (r) => r.put('/items/:id', save));",
      '}',
    ].join('\n'));
    fs.files.set('app/providers/hooks.ts', [
      "import { kernelRegistryToken } from '@solobrand/http';",
      "import { hook } from './hook.js';",
      "export const hooks = { name: 'hooks', register() {}, boot(a: any) { a.make(kernelRegistryToken).routes((r: any) => r.post('/api/hooks/pay', hook)); } };",
    ].join('\n'));
    expect(await strict(fs, manifest)).toEqual([
      ['generator.finding.write_route_not_action', 'app/catalog/routes.ts', 'PUT /api/catalog/items/:id'],
      // 0.2.8 (SB·6): a provider's registry.routes is never mounted by the contract test, so refused whole.
      ['generator.finding.routes_outside_kernel', 'app/providers/hooks.ts', null],
      ['generator.finding.write_route_not_action', 'app/store/index.ts', 'POST /api/store/checkout'],
      ['generator.finding.write_route_dynamic', 'app/store/index.ts', 'POST'],
    ]);
    // Exempt on purpose, with a reason: they pass; a path the lock cannot read, or a registry's routes, never do.
    const exempt = { ...spec, actions_exempt: { 'PUT /api/catalog/items/:id': 'x', 'POST /api/store/checkout': 'x' } };
    expect(await strict(fs, manifest, exempt)).toEqual([
      ['generator.finding.routes_outside_kernel', 'app/providers/hooks.ts', null],
      ['generator.finding.write_route_dynamic', 'app/store/index.ts', 'POST'],
    ]);
  });

  it('a route in a .js or .mjs file is read too; a module loop over routes(router) is not a registry (0.2.8)', async () => {
    const { fs, manifest } = await app();
    fs.files.set('app/legacy/routes.mjs', "export function legacy(router) {}\nexport const mod = { routes(router) { router.delete('/api/legacy/:id', drop); } };\n");
    fs.files.set('app/legacy/plain.js', "registerAppModule({ id: 'x', routes: (r) => r.patch('/api/plain', h) });\n");
    fs.files.set('app/modules/all.ts', "import type { Router } from '@solobrand/http';\nimport { appModules } from '../modules.js';\nexport function moduleRoutes(router: Router): void {\n  for (const m of appModules()) m.routes?.(router);\n}\nexport function outside(router: Router): void { void router; }\nfor (const m of appModules()) m.routes?.(somethingElse);\n");
    expect(await strict(fs, manifest)).toEqual([
      ['generator.finding.write_route_not_action', 'app/legacy/plain.js', 'PATCH /api/plain'],
      ['generator.finding.write_route_not_action', 'app/legacy/routes.mjs', 'DELETE /api/legacy/:id'],
      ['generator.finding.routes_outside_kernel', 'app/modules/all.ts', null],
    ]);
  });

  it('a module whose routes is a function named elsewhere cannot be read, so it is refused', async () => {
    const { fs, manifest } = await app();
    fs.files.set('app/blog/index.ts', "import { registerAppModule } from '../modules.js';\nimport { blogRoutes } from './routes.js';\nregisterAppModule({ id: 'blog', routes: blogRoutes });\n");
    expect(await strict(fs, manifest)).toEqual([['generator.finding.write_route_dynamic', 'app/blog/index.ts', 'routes']]);
    // 0.2.8: a function of the app that takes `router: Router` is read where it is written, so naming it passes.
    fs.files.set('app/blog/routes.ts', "import type { Router } from '@solobrand/http';\nexport function blogRoutes(router: Router): void {\n  router.post('/api/blog/import', h);\n}\n");
    expect(await strict(fs, manifest)).toEqual([['generator.finding.write_route_not_action', 'app/blog/routes.ts', 'POST /api/blog/import']]);
    // Untyped, it is not read there: still refused.
    fs.files.set('app/blog/routes.ts', "export function blogRoutes(router) {\n  router.post('/api/blog/import', h);\n}\n");
    expect(await strict(fs, manifest)).toEqual([['generator.finding.write_route_dynamic', 'app/blog/index.ts', 'routes']]);
  });

  it('without --strict nothing of this is reported', async () => {
    const { fs, manifest } = await app();
    fs.files.delete('app/kernel.ts');
    fs.files.set('app/store/index.ts', "registerAppModule({ id: 'store', routes(router) { router.post('/api/x', h); } });");
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([]);
  });
});

describe('--strict: src/worker.ts answers through the kernel (0.2.8, SB·6)', () => {
  const findings = async (worker: string | null, extra: Record<string, string> = {}) => {
    const { fs, manifest } = await app();
    if (worker === null) fs.files.delete('src/worker.ts');
    else fs.files.set('src/worker.ts', worker);
    for (const [k, v] of Object.entries(extra)) fs.files.set(k, v);
    return (await checkSemantics(fs, '', spec, manifest, { strict: true })).filter((f) => f.messageKey === 'generator.finding.worker_not_delegating').map((f) => f.path);
  };
  const DELEGATE = 'kernelFor(env).fetch(request, env, ctx)';
  const worker = (body: string, more = '') => `import { servePage } from '../app/site/pageHtml.js';\n${more}\nexport default {\n  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {\n${body}\n  },\n} satisfies ExportedHandler<Env>;\n`;
  const PAGE_OK = "export async function servePage(request: Request, env: Env): Promise<Response | null> {\n  if (request.method !== 'GET' && request.method !== 'HEAD') return null;\n  return null;\n}\n";

  it("the template's worker passes; a missing worker does not", async () => {
    expect(await findings(TEMPLATE_WORKER)).toEqual([]);
    expect(await findings(null)).toEqual(['src/worker.ts']);
  });

  it('a page before the kernel passes only when its first statement leaves for anything but GET/HEAD (one hop to the app allowed)', async () => {
    const page = 'function page(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {\n  return servePage(request, env, { ctx });\n}';
    const w = worker(`    return (await page(request, env, ctx)) ?? ${DELEGATE};`, page);
    expect(await findings(w, { 'app/site/pageHtml.ts': PAGE_OK })).toEqual([]);
    // The exit second, or a POST let through, or a page outside the app: refused.
    const late = PAGE_OK.replace("  if (request.method !== 'GET' && request.method !== 'HEAD') return null;\n", "  const u = new URL(request.url);\n  if (request.method !== 'GET' && request.method !== 'HEAD') return null;\n");
    expect(await findings(w, { 'app/site/pageHtml.ts': late })).toEqual(['src/worker.ts']);
    const post = PAGE_OK.replace("request.method !== 'HEAD'", "request.method !== 'POST'");
    expect(await findings(w, { 'app/site/pageHtml.ts': post })).toEqual(['src/worker.ts']);
    expect(await findings(w)).toEqual(['src/worker.ts']);
  });

  it("only a const or function page is read (a let could be reassigned); wrangler's main must be src/worker.ts", async () => {
    const w = (decl: string) => worker(`    return (await page(request, env, ctx)) ?? ${DELEGATE};`, decl);
    const body = "(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> => {\n  if (request.method !== 'GET' && request.method !== 'HEAD') return null;\n  return Promise.resolve(null);\n}";
    expect(await findings(w(`const page = ${body};`))).toEqual([]);
    expect(await findings(w(`let page = ${body};`))).toEqual(['src/worker.ts']);
    const paths = async (wrangler: Record<string, string>) => {
      const { fs, manifest } = await app();
      for (const [k, v] of Object.entries(wrangler)) fs.files.set(k, v);
      return (await checkSemantics(fs, '', spec, manifest, { strict: true })).filter((f) => f.messageKey === 'generator.finding.worker_not_delegating').map((f) => f.path);
    };
    expect(await paths({ 'wrangler.jsonc': '{\n  // comment\n  "main": "src/worker.ts"\n}' })).toEqual([]);
    expect(await paths({ 'wrangler.jsonc': '{ "main": "./src/worker.ts" }' })).toEqual([]);
    expect(await paths({ 'wrangler.jsonc': '{ "main": "src/other.ts" }' })).toEqual(['wrangler.jsonc']);
    expect(await paths({ 'wrangler.toml': 'name = "x"\nmain = "dist/index.js"\n' })).toEqual(['wrangler.toml']);
  });

  it('anything else in fetch is refused', async () => {
    expect(await findings(worker(`    if (new URL(request.url).pathname === '/hook') return new Response('ok');\n    return ${DELEGATE};`))).toEqual(['src/worker.ts']);
    expect(await findings(worker(`    return otherKernel(ctx).fetch(request, env, ctx);`))).toEqual(['src/worker.ts']);
    expect(await findings(worker(`    return new Response('hi');`))).toEqual(['src/worker.ts']);
  });
});

describe('--strict: an exemption names a route the app registers that is no action (0.2.8, SB·6)', () => {
  it('a stale exemption, or one for an action, is refused; a live one passes', async () => {
    const { fs, manifest } = await app();
    fs.files.set('app/routes/api.ts', "import { screenAction } from '@solobrand/actions';\nexport function api(r: any) {\n  r.group({ middleware: ['auth'] }, (g: any) => {\n    g.post('/api/hooks/pay', pay);\n    g.post('/api/do', screenAction(h));\n  });\n}\n");
    const keys = async (exempt: Record<string, string>) =>
      (await checkSemantics(fs, '', { ...spec, actions_exempt: exempt }, manifest, { strict: true })).map((f) => [f.messageKey, f.params?.['route'] ?? null]);
    expect(await keys({ 'POST /api/hooks/pay': 'the provider signs it' })).toEqual([]);
    expect(await keys({ 'POST /api/hooks/pay': 'x', 'POST /api/gone': 'x' })).toEqual([['generator.finding.exempt_stale', 'POST /api/gone']]);
    expect(await keys({ 'POST /api/hooks/pay': 'x', 'POST /api/do': 'x' })).toEqual([['generator.finding.exempt_is_action', 'POST /api/do']]);
  });
});

describe('--strict: every main of wrangler is src/worker.ts (0.2.8, SB·6)', () => {
  it("an environment's main counts too", async () => {
    const { fs, manifest } = await app();
    const paths = async (files: Record<string, string>) => {
      for (const k of ['wrangler.jsonc', 'wrangler.toml']) fs.files.delete(k);
      for (const [k, v] of Object.entries(files)) fs.files.set(k, v);
      return (await checkSemantics(fs, '', spec, manifest, { strict: true })).filter((f) => f.messageKey === 'generator.finding.worker_not_delegating').map((f) => f.path);
    };
    expect(await paths({ 'wrangler.jsonc': '{ "main": "src/worker.ts", "env": { "staging": { "name": "x" } } }' })).toEqual([]);
    expect(await paths({ 'wrangler.jsonc': '{ "main": "src/worker.ts", "env": { "staging": { "main": "src/evil.ts" } } }' })).toEqual(['wrangler.jsonc']);
    expect(await paths({ 'wrangler.toml': 'main = "src/worker.ts"\n[env.staging]\nmain = "src/evil.ts"\n' })).toEqual(['wrangler.toml']);
    expect(await paths({ 'wrangler.toml': 'main = "src/worker.ts" # entry\n[env.staging]\nname = "x"\n' })).toEqual([]);
  });
});


describe('--strict: the bucket (0.2.9, SB·6)', () => {
  const STORAGE = "import { servePublic, servePrivate } from '@solobrand/storage';\n";
  const run = async (files: Record<string, string>, storage?: { public: string[] }) => {
    const { fs, manifest } = await app();
    for (const [k, v] of Object.entries(files)) fs.files.set(k, v);
    const s = storage === undefined ? spec : { ...spec, storage };
    return (await checkSemantics(fs, '', s, manifest, { strict: true })).filter((f) => f.kind === 'storage_exposed').map((f) => [f.messageKey.replace('generator.finding.', ''), f.path, f.params?.['binding'] ?? f.params?.['key'] ?? null]);
  };

  it('servePublic needs app.json storage.public; with it, it passes', async () => {
    const files = { 'app/media.ts': `${STORAGE}export const media = (ctx: any) => servePublic(ctx.request, storageOf(ctx), 'site/a.png');\n` };
    expect(await run(files)).toEqual([['storage_public_undeclared', 'app/media.ts', null]]);
    expect(await run(files, { public: ['site/'] })).toEqual([]);
    // In a plugin too.
    expect(await run({ 'plugins/acme.x/app/files.ts': files['app/media.ts'] })).toEqual([['storage_public_undeclared', 'plugins/acme.x/app/files.ts', null]]);
  });

  it('the bucket binding is never read from the environment; an unreadable name is refused; config and package constants pass', async () => {
    const files = {
      'app/a.ts': "export const a = (env: any) => env.FILES;\n",
      'app/b.ts': "export const b = (ctx: any) => ctx.app.env['FILES'];\n",
      'app/c.ts': "const BUCKET = 'FILES';\nexport const c = (env: any) => env[BUCKET];\n",
      'app/d.ts': "export function d(env: any) { const { FILES } = env; return FILES; }\n",
      'app/e.ts': "export const e = (ctx: any, name: string) => ctx.app.env[name];\n",
      'app/ok.ts': "import { OWNER_ACCESS_KEY_ENV } from '@solobrand/platform/owner-access';\nimport { d1From } from '@solobrand/db';\nexport const k = (ctx: any) => [ctx.app.env['APP_KEY'], ctx.app.env[OWNER_ACCESS_KEY_ENV]];\nexport function db(app: any) { const { binding } = app.config.section(databaseConfig); return d1From(app.env, binding); }\n",
      // A name from config/ could be the bucket's (SB·6): read through d1From, never env[name].
      'app/f.ts': "export function db(app: any) { const { binding } = app.config.section(databaseConfig); return app.env[binding]; }\n",
    };
    expect(await run(files)).toEqual([
      ['storage_bucket_direct', 'app/a.ts', 'FILES'],
      ['storage_bucket_direct', 'app/b.ts', 'FILES'],
      ['storage_bucket_direct', 'app/c.ts', 'FILES'],
      ['storage_bucket_direct', 'app/d.ts', 'FILES'],
      ['storage_env_unreadable', 'app/e.ts', null],
      ['storage_env_unreadable', 'app/f.ts', null],
    ]);
    // The binding is the one wrangler declares.
    expect(await run({ 'wrangler.jsonc': '{ "main": "src/worker.ts", "r2_buckets": [{ "binding": "MEDIA", "bucket_name": "x" }] }', 'app/m.ts': 'export const m = (env: any) => [env.MEDIA, env.FILES];\n' })).toEqual([['storage_bucket_direct', 'app/m.ts', 'MEDIA']]);
  });

  it('a file of storage.get is never streamed raw; servePrivate never serves a literal key under a public prefix', async () => {
    const raw = "export async function f(storage: any, k: string) {\n  const object = await storage.get(k);\n  return new Response(object.body, { headers: { 'Content-Type': 'text/html' } });\n}\nexport async function g(ctx: any, k: string) {\n  return new Response((await storageOf(ctx).get(k))?.body);\n}\n";
    expect(await run({ 'app/raw.ts': raw })).toEqual([
      ['storage_raw_response', 'app/raw.ts', null],
      ['storage_raw_response', 'app/raw.ts', null],
    ]);
    // By where it comes from, not by its name (SB·6): storageOf, make(storageToken), a parameter typed Storage.
    const traced = [
      "import { storageToken, type Storage } from '@solobrand/storage';",
      'export async function a(ctx: any, k: string) { const s = storageOf(ctx); const o = await s.get(k); return new Response(o.body); }',
      'export async function b(app: any, k: string) { const x = app.make(storageToken); const y = x; const z = await y.get(k); return new Response(z?.body); }',
      'export async function c(st: Storage, k: string) { const it = await st.get(k); return new Response(it.body); }',
      'export async function ok(k: string) { const page = await fetch(k); return new Response(page.body); }',
      '',
    ].join('\n');
    expect(await run({ 'app/traced.ts': traced })).toEqual([
      ['storage_raw_response', 'app/traced.ts', null],
      ['storage_raw_response', 'app/traced.ts', null],
      ['storage_raw_response', 'app/traced.ts', null],
    ]);
    const priv = `${STORAGE}export const p = (ctx: any, id: string) => [servePrivate(ctx.request, storageOf(ctx), \`dossiers/\${id}.pdf\`), servePrivate(ctx.request, storageOf(ctx), \`site/\${id}\`)];\n`;
    expect(await run({ 'app/priv.ts': priv }, { public: ['site/'] })).toEqual([['storage_private_under_public', 'app/priv.ts', 'site/']]);
  });
});

describe('app.json storage.public (0.2.9)', () => {
  it('each prefix ends in / and is plain; no repeats', async () => {
    const { validateSpec } = await import('../spec/parse.js');
    const keys = (pub: string[]) => validateSpec({ ...spec, storage: { public: pub } }).map((i) => i.key);
    expect(keys(['site/', 'variants/media/'])).toEqual([]);
    for (const bad of ['site', '/site/', 'a/../b/', 'a//b/', 'a%2f/', 'a b/']) expect(keys([bad]), bad).toEqual(['generator.spec.public_prefix']);
    expect(keys(['site/', 'site/'])).not.toEqual([]);
  });
});
