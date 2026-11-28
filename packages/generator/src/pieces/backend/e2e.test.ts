/**
 * End to end: the generated app from fixtures/reservas.app.json, wired the way
 * the template's kernel would, and its generated tests run with vitest against
 * the real kernel, router, validator, query builder, migrator, authProvider and
 * an in-memory D1 (SQLite). Three stand-ins until their fronts land: db's real Migrator re-exported, a minimal
 * Gate (F3's is still a stub) and the `actingAs` hook as a global middleware
 * (the real guards do not read it yet, see CONTRACT-CHANGES.md).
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

const KERNEL = `import { AppError, createApplication } from '@solobrand/core';
import { authMiddlewareMap, createAuthProvider, resolveAuthConfig, type Gate, type Policy } from '@solobrand/auth';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createKernel, type Kernel } from '@solobrand/http';
import { testPrincipalMiddleware } from '@solobrand/testing/hook';
import { registerPolicies } from './policies/index.js';
import { registerRoutes } from './routes/index.js';

// Minimal gate for the e2e run: policy by __subject, deny when unlisted or no user.
function makeGate(): Gate {
  const policies = new Map<string, Policy>();
  const allows = async (user: Parameters<Gate['allows']>[0], ability: string, subject?: object): Promise<boolean> => {
    if (user === null || subject === undefined) return false;
    const name = (subject as { __subject?: unknown }).__subject;
    const check = typeof name === 'string' ? policies.get(name)?.[ability] : undefined;
    return check ? (await check(user, subject)) === true : false;
  };
  return {
    define() {
      throw new Error('unused');
    },
    policy(name, policy) {
      policies.set(name, policy as Policy);
    },
    allows,
    async authorize(user, ability, subject, options) {
      if (!(await allows(user, ability, subject))) throw new AppError(options?.hide ? 'not_found' : 'forbidden');
    },
  };
}

export function kernel(env: Record<string, unknown>): Kernel {
  const config = { appUrl: 'https://app.test', passwords: { iterations: 10_000 }, tokens: { scopes: ['mesas:write'] } };
  const gate = makeGate();
  registerPolicies(gate);
  const app = createApplication({ env, providers: [createAuthProvider(config, { gate: () => gate })] });
  app.instance(dbTokens.database, createDatabase(env['DB'] as D1Database));
  return createKernel({
    app,
    routes: registerRoutes,
    middleware: { ...authMiddlewareMap(resolveAuthConfig([config], env)), 'test.principal': testPrincipalMiddleware },
    global: ['test.principal'],
  });
}
`;

const pkgs = ['core', 'validation', 'http', 'db', 'auth', 'storage', 'platform', 'testing'];
const VITEST_CONFIG = `import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: {
    alias: [
      { find: /^@solobrand\\/testing\\/hook$/, replacement: ${JSON.stringify(join(repo, 'packages/testing/src/hook.ts'))} },
      { find: /^@solobrand\\/db$/, replacement: ${JSON.stringify(join(dir, 'db-shim.ts'))} },
${pkgs.filter((p) => p !== 'db').map((p) => `      { find: /^@solobrand\\/${p}$/, replacement: ${JSON.stringify(join(repo, 'packages', p, 'src/index.ts'))} },`).join('\n')}
    ],
  },
  test: { include: ['tests/**/*.test.ts'], exclude: [], reporters: ['verbose'] },
});
`;

// F2's Migrator is implemented but packages/db/src/index.ts still exports the stub; until the
// integrator swaps it, the e2e run re-exports db with the real one (explicit export wins over \`export *\`).
const DB_SHIM = `export * from ${JSON.stringify(join(repo, 'packages/db/src/index.ts'))};
export { createMigrator } from ${JSON.stringify(join(repo, 'packages/db/src/migrations/migrator.ts'))};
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
    writeFileSync(join(dir, 'db-shim.ts'), DB_SHIM);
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
