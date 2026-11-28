/**
 * End to end: the generated app from fixtures/reservas.app.json, wired the way the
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

const FIXTURE = JSON.parse(readFileSync(join(here, '../../../fixtures/reservas.app.json'), 'utf8')) as AppSpec;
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

const pkgs = ['core', 'validation', 'http', 'db', 'auth', 'storage', 'platform', 'testing'];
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
  it('fixtures/reservas.app.json', () => {
    const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/reservas.app.json'), 'utf8')) as AppSpec;
    rmSync(dir, { recursive: true, force: true });
    for (const f of generateBackend(spec)) {
      const p = join(dir, f.path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.contents);
    }
    writeFileSync(join(dir, 'app/kernel.ts'), KERNEL);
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
