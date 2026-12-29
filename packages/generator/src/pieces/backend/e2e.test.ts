/**
 * End to end: the generated app from fixtures/bookings.app.json, wired the way the
 * template's kernel does, and its generated tests run with vitest against the real
 * kernel, router, validator, query builder, migrator, authProvider (gate, guards reading
 * the actingAs() hook, CSRF) and an in-memory D1 (SQLite). No stand-ins.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { AppSpec } from '../../contracts.js';
import { generateBackend } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../../..');
const dir = join(repo, 'node_modules', '.cache', `sb-backend-e2e-${process.pid}`);

const FIXTURE = JSON.parse(readFileSync(join(here, '../../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
const SCOPES = FIXTURE.auth?.api_tokens ? FIXTURE.auth.api_tokens.scopes : [];

const KERNEL = `import { createAuthProvider, authTokens, DatabaseSessionManager, SessionGuard } from '@solobrand/auth';
import { createApplication, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, readTestPrincipal, type Kernel } from '@solobrand/http';
import { registerPolicies } from './policies/index.js';
import { registerRoutes } from './routes/index.js';

// What the template's kernel does: the auth provider brings its gate, guards, middleware and
// globals (through the kernel registry); the app registers its policies and routes.
export function kernel(env: Record<string, unknown>): Kernel {
  const config = { appUrl: 'https://app.test', passwords: { iterations: 10_000 }, tokens: { scopes: ${JSON.stringify(SCOPES)} } };
  const appProvider: ServiceProvider = {
    name: 'app',
    register(a) {
      a.instance(dbTokens.database, createDatabase(env['DB'] as D1Database));
    },
    boot(a) {
      registerPolicies(a.make(authTokens.gate));
    },
  };
  // defaultAuthParts.sessionGuard does not pass the actingAs() reader yet (the token guard
  // does); the session guard's own option wires it. Only active with SOLOBRAND_TESTING=1.
  const auth = createAuthProvider(config, {
    sessionGuard: (_config, c) => new SessionGuard(c.make(authTokens.sessions) as DatabaseSessionManager, { readTestPrincipal }),
  });
  const app = createApplication({ env, providers: [auth, appProvider] });
  return createKernel({ app, routes: appRoutes });
}

// What the template's kernel exports: the routes the kernel mounts, which the contract test mounts too.
export const appRoutes = registerRoutes;
`;

/**
 * The same kernel plus one route that runs the generated actions through the action runner, as
 * the app's MCP (M11) and SoloBrand's signed door (M10) will: who calls comes from the request
 * (a real token or session), the surface from the test.
 */
const ACTIONS_KERNEL = `import { createActionRunner, d1ActionStores, principalOf, type ActionSurface } from '@solobrand/actions';
import { dbTokens } from '@solobrand/db';
import type { Kernel, Router } from '@solobrand/http';
import { actions } from './actions.generated.js';
import { kernel as base } from './kernel.js';
import { registerRoutes } from './routes/index.js';
import { createKernel } from '@solobrand/http';

export function actionRoutes(router: Router): void {
  registerRoutes(router);
  // A stand-in for the app's MCP (sessions and keys alike): a key only enters a route that names a
  // scope (P26-22-F2), so this one names the fixture's; the runner still checks each action's own.
  router.group({ middleware: ['auth', 'scope:dining_tables:write'] }, (r) => {
    r.post('/__actions/:action', async (ctx) => {
      const body = await ctx.body();
      const surface = body['surface'] as ActionSurface;
      const via = surface === 'solobrand' && ctx.user !== null ? { kind: 'solobrand' as const, actor: { email: ctx.user.email, role: 'owner' } } : { kind: 'app' as const };
      const runner = createActionRunner({ actions, ...d1ActionStores(ctx.container.make(dbTokens.database)) });
      const result = await runner.run(ctx.params['action'] ?? '', body['input'] ?? {}, {
        principal: principalOf(ctx, via),
        surface,
        context: ctx,
        locale: 'en',
        ...(body['confirm'] === true ? { confirm: true } : {}),
        ...(typeof body['confirmation_id'] === 'string' ? { confirmation_id: body['confirmation_id'] } : {}),
      });
      return Response.json(result);
    });
  });
}

export { base };
export type { Kernel };
export const unused = createKernel;
`;

const ACTIONS_TEST = `import { d1ApprovalStore } from '@solobrand/actions';
import { authMigrations } from '@solobrand/auth';
import { createTestApp, type TestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { kernelWithActions } from '../app/kernel-actions.js';
import { migrations } from '../database/migrations/index.js';
import { createUser, signIn, tokenFor } from './support.js';

type Result = { ok: boolean; status: number; data?: any; error?: { code: string; fields?: Record<string, string[]> }; confirmation_id?: string; preview?: unknown };

async function app(): Promise<TestApp> {
  return createTestApp({ kernel: kernelWithActions, migrations: [...authMigrations, ...migrations] });
}

async function run(client: TestApp, action: string, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Result> {
  const res = await client.request('/__actions/' + action, { method: 'POST', json: body, headers });
  expect(res.status).toBe(200);
  return res.json<Result>();
}

describe('the generated CRUD runs as declared actions (M5)', () => {
  it('through the MCP with a real token: its scope, and confirm in two steps', async () => {
    const t = await app();
    const alice = await createUser(t, 'alice@example.com');
    const token = await tokenFor(t, alice, ['dining_tables:write']);
    const bearer = { Authorization: 'Bearer ' + token };
    const client = t.anotherClient();
    const input = { name: 'Window', capacity: 4 };
    const first = await run(client, 'dining_tables.create_dining_table', { surface: 'mcp', input }, bearer);
    expect(first.error?.code).toBe('needs_confirmation');
    expect(typeof first.confirmation_id).toBe('string');
    expect((await t.request('/api/dining-tables')).status).toBe(200);
    expect((await (await t.request('/api/dining-tables')).json<{ data: unknown[] }>()).data).toEqual([]);
    // The key alone never runs it; what a person approved, it runs.
    const again = { surface: 'mcp', input, confirm: true, confirmation_id: first.confirmation_id };
    expect((await run(client, 'dining_tables.create_dining_table', again, bearer)).ok).toBe(false);
    const row = await t.db.first<{ id: number }>('select id from users where email = ?', ['alice@example.com']);
    expect(await d1ApprovalStore(t.db).decide(first.confirmation_id ?? '', 'user:' + String(row?.id), true, new Date())).toBe(true);
    const done = await run(client, 'dining_tables.create_dining_table', again, bearer);
    expect(done).toMatchObject({ ok: true, data: { name: 'Window', capacity: 4, active: true } });
    const listed = await run(client, 'dining_tables.list_dining_tables', { surface: 'mcp', input: {} }, bearer);
    expect(listed).toMatchObject({ ok: true, data: { items: [{ name: 'Window' }], meta: { page: 1 } } });
    // A key reaches only what declares its scope: customers declare none.
    expect((await run(client, 'customers.create_customer', { surface: 'mcp', input: { name: 'x' } }, bearer)).error?.code).toBe('key_scope');
    expect((await run(client, 'dining_tables.update_dining_table', { surface: 'mcp', input: { id: done.data.id, name: 'Door' } }, bearer)).error?.code).toBe('needs_confirmation');
    // Nor does the key go round it by the CRUD's own route; the person's session does run it.
    expect((await client.request('/api/dining-tables', { headers: bearer })).status).toBe(200);
    expect((await client.request('/api/dining-tables/' + String(done.data.id), { method: 'PUT', json: { name: 'Door' }, headers: bearer })).status).toBe(403);
    expect((await client.request('/api/dining-tables', { method: 'POST', json: input, headers: bearer })).status).toBe(403);
  });

  it('through SoloBrand as the signed-in owner: the policy, the rules and the owner filter are the same as on screen', async () => {
    const t = await app();
    const alice = await createUser(t, 'alice@example.com');
    const bob = await createUser(t, 'bob@example.com');
    const as = await signIn(t, alice);
    const bs = await signIn(t.anotherClient(), bob);

    const created = await run(as, 'customers.create_customer', { surface: 'solobrand', input: { name: 'Ana', email: 'ana@example.com' } });
    expect(created).toMatchObject({ ok: true, data: { name: 'Ana' } });
    const id = created.data.id;
    const shown = await as.request('/api/customers/' + id);
    expect((await shown.json<{ data: { name: string } }>()).data.name).toBe('Ana');

    const invalid = await run(as, 'customers.create_customer', { surface: 'solobrand', input: { name: 'x'.repeat(121) } });
    expect(invalid.error?.code).toBe('invalid_input');
    expect(Object.keys(invalid.error?.fields ?? {})).toContain('name');

    const foreign = await run(bs, 'customers.show_customer', { surface: 'solobrand', input: { id } });
    const missing = await run(bs, 'customers.show_customer', { surface: 'solobrand', input: { id: 999999 } });
    expect(foreign).toEqual(missing);
    expect(foreign.error?.code).toBe('not_found');
    expect((await run(bs, 'customers.update_customer', { surface: 'solobrand', input: { id, name: 'Mine' } })).error?.code).toBe('not_found');
    // Not even a confirmation for someone else's row.
    const stranger = await run(bs, 'customers.delete_customer', { surface: 'solobrand', input: { id } });
    expect(stranger.error?.code).toBe('not_found');
    expect(stranger.confirmation_id).toBeUndefined();

    const renamed = await run(as, 'customers.update_customer', { surface: 'solobrand', input: { id, name: 'Ana María', user_id: bob.id } });
    expect(renamed).toMatchObject({ ok: true, data: { name: 'Ana María' } });
    const page = await run(as, 'customers.list_customers', { surface: 'solobrand', input: { q: 'María' } });
    expect(page.data.items.map((r: { id: number }) => r.id)).toEqual([id]);
    expect((await run(bs, 'customers.list_customers', { surface: 'solobrand', input: {} })).data.items).toEqual([]);

    const ask = await run(as, 'customers.delete_customer', { surface: 'solobrand', input: { id } });
    expect(ask.error?.code).toBe('needs_confirmation');
    expect((await run(as, 'customers.delete_customer', { surface: 'solobrand', input: { id }, confirm: true, confirmation_id: ask.confirmation_id })).ok).toBe(true);
    expect((await as.request('/api/customers/' + id)).status).toBe(404);
  });

  it('a session is never the MCP, and the screen routes answer as before', async () => {
    const t = await app();
    const alice = await createUser(t, 'alice@example.com');
    const as = await signIn(t, alice);
    expect((await run(as, 'customers.list_customers', { surface: 'mcp', input: {} })).error?.code).toBe('surface_off');
    expect((await as.request('/api/customers', { method: 'POST', json: { name: 'Ana' } })).status).toBe(201);
  });
});
`;

function fillHueco(path: string, name: string, body: readonly string[]): void {
  const text = readFileSync(path, 'utf8');
  const open = text.indexOf(`// @hueco ${name}`);
  const close = text.indexOf('// @fin-hueco', open);
  if (open === -1 || close === -1) throw new Error(`no hueco ${name} in ${path}`);
  const start = text.indexOf('\n', open) + 1;
  const indent = /^\s*/.exec(text.slice(start))?.[0] ?? '';
  let out = text.slice(0, start) + body.map((l) => indent + l).join('\n') + '\n' + text.slice(text.lastIndexOf('\n', close) + 1);
  if (!out.includes("from '@solobrand/db'")) out = out.replace("import type { HttpContext }", "import { dbTokens } from '@solobrand/db';\nimport type { HttpContext }");
  writeFileSync(path, out);
}

const DECLARED_TEST = `import { authMigrations } from '@solobrand/auth';
import { createTestApp, type TestApp } from '@solobrand/testing';
import { describe, expect, it } from 'vitest';
import { kernelWithActions } from '../app/kernel-actions.js';
import { migrations } from '../database/migrations/index.js';
import { createUser, signIn, tokenFor } from './support.js';

async function app(): Promise<TestApp> {
  return createTestApp({ kernel: kernelWithActions, migrations: [...authMigrations, ...migrations] });
}

async function booking(as: TestApp): Promise<number> {
  const c = await as.request('/api/customers', { method: 'POST', json: { name: 'Ana' } });
  const customer = (await c.json<{ data: { id: number } }>()).data.id;
  const b = await as.request('/api/bookings', { method: 'POST', json: { customer_id: customer, date: '2026-12-24T20:00:00Z', party_size: 2, total: 1000, status: 'pending' } });
  expect(b.status).toBe(201);
  return (await b.json<{ data: { id: number } }>()).data.id;
}

describe('app.json actions (M6): a generated contract, the app\\'s code in huecos', () => {
  it('the screen route runs the action for the owner; someone else gets 404; a guest 401', async () => {
    const t = await app();
    const alice = await createUser(t, 'alice@example.com');
    const bob = await createUser(t, 'bob@example.com');
    const as = await signIn(t, alice);
    const id = await booking(as);
    const bs = await signIn(t.anotherClient(), bob);
    expect((await bs.request('/api/bookings/' + id + '/confirm', { method: 'POST', json: {} })).status).toBe(404);
    expect((await t.anotherClient().request('/api/bookings/' + id + '/confirm', { method: 'POST', json: {} })).status).toBe(401);
    const bad = await as.request('/api/bookings/' + id + '/confirm', { method: 'POST', json: { note: 'x'.repeat(201) } });
    expect(bad.status).toBe(422);
    expect(Object.keys((await bad.json<{ errors: Record<string, string[]> }>()).errors)).toEqual(['note']);
    const done = await as.request('/api/bookings/' + id + '/confirm', { method: 'POST', json: { note: 'window seat' } });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ data: { status: 'confirmed' } });
    const shown = await as.request('/api/bookings/' + id);
    expect((await shown.json<{ data: { status: string; notes: string } }>()).data).toMatchObject({ status: 'confirmed', notes: 'window seat' });
  });

  it('a key on the screen route is refused (keys use the MCP), and over the runner it needs a scope', async () => {
    const t = await app();
    const alice = await createUser(t, 'alice@example.com');
    const as = await signIn(t, alice);
    const id = await booking(as);
    const token = await tokenFor(t, alice, ['dining_tables:write']);
    const client = t.anotherClient();
    const res = await client.request('/api/bookings/' + id + '/confirm', { method: 'POST', json: {}, headers: { Authorization: 'Bearer ' + token } });
    expect(res.status).toBe(403);
    // Refused before the runner since P26-22-F2: a plain \`auth\` route takes no key (it was surface_off).
    expect((await res.json<{ message: string }>()).message).toMatch(/scope/);
    const viaMcp = await client.request('/__actions/bookings.confirm_booking', { method: 'POST', json: { surface: 'mcp', input: { id } }, headers: { Authorization: 'Bearer ' + token } });
    expect((await viaMcp.json<{ error: { code: string } }>()).error.code).toBe('key_scope');
  });

  it('a public action answers anyone, with only its declared output', async () => {
    const t = await app();
    const alice = await createUser(t, 'alice@example.com');
    await (await signIn(t.anotherClient(), alice)).request('/api/dining-tables', { method: 'POST', json: { name: 'A', capacity: 2 } });
    const res = await t.anotherClient().request('/api/availability/free-tables');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { free: 1 } });
  });
});
`;

/** What every app has even without plugins (the template's composition): the contract test reads it. */
const PLUGINS_COMPOSITION = `import { defineAppPlugin, definePlugins, pluginAction } from '@solobrand/plugins';
// One plugin with an action that has a route: the contract test must see it (SB·6b).
const manifest = {
  id: 'acme.bookings.notes',
  version: '1.0.0',
  name: { es: 'Notas', en: 'Notes' },
  description: { es: 'Notas', en: 'Notes' },
  publisher: 'acme',
  targets: { '*': '*' },
  framework: '^0.2',
  requires: {},
  permissions: ['notes.manage'],
  settings: {},
  services: [],
  events: { emits: [], listens: [] },
  provides: {},
  consumes: {},
  actions: {
    'notes.archive_notes': { label: { es: 'Archivar notas', en: 'Archive notes' }, who: { permission: 'notes.manage' }, risk: 'safe', undone_by: 'notes.archive_notes', route: 'POST /api/notes/archive' },
  },
};
export const plugins = definePlugins({
  context: { app: 'bookings', appVersion: '0.1.0', framework: '0.2.1', host: { team: '1.0.0', http: '1.0.0', i18n: '1.0.0', api: '1.0.0', plugins: '1.0.0' } },
  plugins: [{ manifest, app: defineAppPlugin({ actions: { 'notes.archive_notes': pluginAction({ handle: () => ({ archived: 0 }) }) } }) }],
  themes: [],
});
`;

const pkgs = ['core', 'validation', 'http', 'db', 'auth', 'storage', 'platform', 'testing', 'actions', 'plugins'];
const VITEST_CONFIG = `import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@solobrand\\/testing\\/hook$/, replacement: ${JSON.stringify(join(repo, 'packages/testing/src/hook.ts'))} },
${pkgs.map((p) => `      { find: /^@solobrand\\/${p}$/, replacement: ${JSON.stringify(join(repo, 'packages', p, 'src/index.ts'))} },`).join('\n')}
    ],
  },
  test: { include: ['tests/**/*.test.ts'], exclude: [], reporters: ['verbose'] },
});
`;

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('generated tests pass against the real stack', () => {
  it('fixtures/bookings.app.json', () => {
    const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
    rmSync(dir, { recursive: true, force: true });
    for (const f of generateBackend(spec)) {
      const p = join(dir, f.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.contents);
    }
    writeFileSync(join(dir, 'app/kernel.ts'), KERNEL);
    writeFileSync(join(dir, 'app/plugins.generated.ts'), PLUGINS_COMPOSITION);
    writeFileSync(join(dir, 'app/actions-routes.ts'), ACTIONS_KERNEL);
    writeFileSync(join(dir, 'app/kernel-actions.ts'), KERNEL.replace("import { registerRoutes } from './routes/index.js';", "import { actionRoutes as registerRoutes } from './actions-routes.js';").replace('export function kernel(', 'export function kernelWithActions('));
    writeFileSync(join(dir, 'tests/actions.e2e.test.ts'), ACTIONS_TEST);
    // What the app writes in the huecos of its declared actions (M6); the skeleton stays generated.
    fillHueco(join(dir, 'app/actions/bookings/ConfirmBookingAction.ts'), 'bookings.confirm_booking.handle', [
      'const db = call.context.container.make(dbTokens.database);',
      "await Booking.query<BookingAttrs>(db).where('id', record?.id ?? 0).update({ status: 'confirmed', notes: (input['note'] as string | null | undefined) ?? null });",
      "return { status: 'confirmed', internal: 'never leaves' };",
    ]);
    fillHueco(join(dir, 'app/actions/availability/CountFreeTablesAction.ts'), 'availability.count_free_tables.handle', [
      'const db = call.context.container.make(dbTokens.database);',
      "const row = await db.first<{ n: number }>('select count(*) as n from dining_tables where active = 1');",
      'void input; void record;',
      'return { free: Number(row?.n ?? 0) };',
    ]);
    writeFileSync(join(dir, 'tests/declared-actions.e2e.test.ts'), DECLARED_TEST);
    writeFileSync(join(dir, 'vitest.config.ts'), VITEST_CONFIG);
    let output = '';
    let failed = false;
    try {
      output = execFileSync(process.execPath, [join(repo, 'node_modules/vitest/vitest.mjs'), 'run', '--root', dir], {
        encoding: 'utf8',
        stdio: 'pipe',
        env: { ...process.env, CI: '1', NO_COLOR: '1' },
      });
    } catch (error) {
      const e = error as { stdout?: string; stderr?: string };
      output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
      failed = true;
    }
    expect(failed ? output : '', 'generated tests failed').toBe('');
    expect(output).toMatch(/Tests\s+\d+ passed/);
    expect(output).toContain('tests/actions.e2e.test.ts');
    expect(output).toContain('tests/declared-actions.e2e.test.ts');
    expect(output).toContain('tests/actions.contract.test.ts');
    // The plugin's action went through every per-action case and the plugin-off case.
    expect(output).toMatch(/notes\.archive_notes: a guest/);
    expect(output).toContain('an action of a plugin does not exist while the plugin is off');
  }, 180_000);
});
