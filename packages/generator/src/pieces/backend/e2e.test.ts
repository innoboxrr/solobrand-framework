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
  return createKernel({ app, routes: registerRoutes });
}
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
  router.group({ middleware: ['auth'] }, (r) => {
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

const ACTIONS_TEST = `import { authMigrations } from '@solobrand/auth';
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
    const done = await run(client, 'dining_tables.create_dining_table', { surface: 'mcp', input, confirm: true, confirmation_id: first.confirmation_id }, bearer);
    expect(done).toMatchObject({ ok: true, data: { name: 'Window', capacity: 4, active: true } });
    const listed = await run(client, 'dining_tables.list_dining_tables', { surface: 'mcp', input: {} }, bearer);
    expect(listed).toMatchObject({ ok: true, data: { items: [{ name: 'Window' }], meta: { page: 1 } } });
    // A key reaches only what declares its scope: customers declare none.
    expect((await run(client, 'customers.create_customer', { surface: 'mcp', input: { name: 'x' } }, bearer)).error?.code).toBe('key_scope');
    expect((await run(client, 'dining_tables.update_dining_table', { surface: 'mcp', input: { id: done.data.id, name: 'Door' } }, bearer)).ok).toBe(true);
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

const pkgs = ['core', 'validation', 'http', 'db', 'auth', 'storage', 'platform', 'testing', 'actions'];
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
    writeFileSync(join(dir, 'app/actions-routes.ts'), ACTIONS_KERNEL);
    writeFileSync(join(dir, 'app/kernel-actions.ts'), KERNEL.replace("import { registerRoutes } from './routes/index.js';", "import { actionRoutes as registerRoutes } from './actions-routes.js';").replace('export function kernel(', 'export function kernelWithActions('));
    writeFileSync(join(dir, 'tests/actions.e2e.test.ts'), ACTIONS_TEST);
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
  }, 180_000);
});
