/**
 * The generated backend must compile against the frozen contracts of
 * @solobrand/core, http, db, auth, validation, platform and testing.
 * Writes the files to a temp dir and runs `tsc --noEmit` with the repo's
 * strict base config (plus noUnusedLocals).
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
// Inside node_modules so `vitest`, `zod` and the workers types resolve like in an app.
const dir = join(repo, 'node_modules', '.cache', `sb-backend-typecheck-${process.pid}`);

const KERNEL = `import { authTokens } from '@solobrand/auth';
import { createApplication } from '@solobrand/core';
import { createKernel, type Kernel } from '@solobrand/http';
import { registerPolicies } from './policies/index.js';
import { registerRoutes } from './routes/index.js';

// Stand-in for the template's kernel (F5): wires what the generator produces.
export function kernel(env: Record<string, unknown>): Kernel {
  const app = createApplication({ env });
  registerPolicies(app.make(authTokens.gate));
  return createKernel({ app, routes: appRoutes });
}

// The template's kernel exports the routes it mounts: the contract test mounts them too.
export const appRoutes = registerRoutes;
`;

// Proves the contracts really resolved: against \`any\` these expectations would be unused and fail.
const SENTINEL = `import type { Blueprint } from '@solobrand/db';
import type { Gate } from '@solobrand/auth';
export function sentinel(t: Blueprint, gate: Gate): void {
  // @ts-expect-error money() takes only a name
  t.money('a', 2);
  // @ts-expect-error policy() needs a name and a policy
  gate.policy('X');
}
`;

/** What every app has even without plugins (the template's composition): the contract test reads it. */
const PLUGINS_COMPOSITION = `import { definePlugins } from '@solobrand/plugins';
export const plugins = definePlugins({
  context: { app: 'bookings', appVersion: '0.1.0', framework: '0.2.1', host: { team: '1.0.0', http: '1.0.0', i18n: '1.0.0', api: '1.0.0', plugins: '1.0.0' } },
  plugins: [],
  themes: [],
});
`;

const pkgs = ['core', 'validation', 'http', 'db', 'auth', 'storage', 'platform', 'testing', 'actions', 'plugins'];

function typecheck(spec: AppSpec): string {
  rmSync(dir, { recursive: true, force: true });
  for (const f of generateBackend(spec)) {
    const p = join(dir, f.path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.contents);
  }
  writeFileSync(join(dir, 'app/kernel.ts'), KERNEL);
  writeFileSync(join(dir, 'app/plugins.generated.ts'), PLUGINS_COMPOSITION);
  writeFileSync(join(dir, 'sentinel.ts'), SENTINEL);
  const tsconfig = {
    extends: join(repo, 'tsconfig.base.json'),
    compilerOptions: {
      composite: false,
      declaration: false,
      declarationMap: false,
      sourceMap: false,
      noEmit: true,
      noUnusedLocals: true,
      paths: Object.fromEntries(pkgs.map((p) => [`@solobrand/${p}`, [join(repo, 'packages', p, 'src', 'index.ts')]])),
    },
    include: ['**/*.ts'],
  };
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2));
  try {
    execFileSync(process.execPath, [join(repo, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', dir], { encoding: 'utf8', stdio: 'pipe' });
    return '';
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return `${e.stdout ?? ''}${e.stderr ?? ''}` || String(error);
  }
}

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('generated backend type-checks against the contracts', () => {
  it('fixtures/bookings.app.json', () => {
    const spec = JSON.parse(readFileSync(join(here, '../../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
    expect(typecheck(spec)).toBe('');
  }, 120_000);

  it('a spec with every field type, User relation, unique, hidden and no policy', () => {
    const spec: AppSpec = {
      app: 'kitchen-sink',
      locales: ['en'],
      models: {
        Category: { fields: { name: 'string|unique', slug: 'string|max:60|alpha_dash' }, policy: { public: ['index', 'show'] } },
        Product: {
          fields: {
            title: 'string',
            body: 'text|nullable',
            contact: 'email',
            site: 'url|nullable',
            phone: 'phone',
            ref: 'uuid',
            stock: 'integer|min:0',
            views: 'bigint|default:0',
            active: 'boolean',
            starts_on: 'date',
            at: 'datetime|nullable',
            meta: 'json|nullable',
            price: 'money|min:0',
            kind: 'enum:a,b,señal',
            secret: 'string|hidden|nullable',
          },
          belongs_to: ['Category'],
          has_many: ['Review'],
          policy: { owner: 'owner_id', scopes: { store: 'products:write' } },
          searchable: ['title'],
          events: { store: 'product.created', destroy: 'product.removed' },
        },
        Review: { fields: { stars: 'integer|min:1|max:5' }, belongs_to: ['Product', 'User'], actions: ['index', 'store'] },
        Audit: { fields: { line: 'text' } },
      },
    };
    expect(typecheck(spec)).toBe('');
  }, 120_000);
});
