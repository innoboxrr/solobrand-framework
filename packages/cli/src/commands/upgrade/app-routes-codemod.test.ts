/** The 0.2.7 codemod of @solobrand/cli: the kernel mounts an exported appRoutes, which the contract test mounts too (7.19). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/kernel-0.2.6.ts.txt'), 'utf8');
const TEMPLATE = readFileSync(join(CLI, '../../templates/app/app/kernel.ts'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.7', module: './codemods/0.2.7-app-routes.mjs', dir: CLI };

async function upgrade(files: Record<string, string>) {
  const cwd = tempDir('sb-app-routes-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.2.6', to: '0.2.7', log: (m) => logs.push(m) });
  const read = (p: string): string | null => (existsSync(join(cwd, p)) ? readFileSync(join(cwd, p), 'utf8') : null);
  return { r, logs, read };
}

/** A kernel of its own, like a store's: more imports, its own middleware, a different parameter name. */
const CUSTOM = `import { D1RateLimitStore, createKernel, rateLimit, type D1Like, type Kernel } from '@solobrand/http';
import { createApp } from '../bootstrap/app.js';
import { apiRoutes } from './routes/api.js';
import { registerRoutes } from './routes/index.js';

export function kernel(env: Record<string, unknown>): { kernel: Kernel } {
  const app = createApp(env);
  const middleware = {
    // A brace in a comment or a string does not confuse it: { "not": "code" }
    'catalog-import': rateLimit([{ max: 30, perSeconds: 60 }], new D1RateLimitStore(env['DB'] as D1Like), { name: '}{' }),
  };
  const built = createKernel({
    app,
    routes: (r) => {
      // Your own routes (written by hand).
      apiRoutes(r);
      if (env['LEGACY'] === '1') {
        r.get('/old', () => new Response('gone', { status: 410 }));
      }
      // The routes app.json generates (\`sb generate\`).
      registerRoutes(r);
    },
    middleware,
  });
  return { kernel: built };
}
`;

describe('codemod 0.2.7: appRoutes', () => {
  it('the kernel sb new 0.2.6 wrote becomes exactly the template of now; twice changes nothing', async () => {
    const { r, read } = await upgrade({ 'app/kernel.ts': OLD });
    expect(r.changed).toEqual(['app/kernel.ts']);
    expect(read('app/kernel.ts')).toBe(TEMPLATE);
    expect((await upgrade({ 'app/kernel.ts': TEMPLATE })).r.changed).toEqual([]);
  });

  it('a kernel of its own keeps its routes, in order, with its parameter name, inside appRoutes', async () => {
    const { r, read } = await upgrade({ 'app/kernel.ts': CUSTOM });
    expect(r.changed).toEqual(['app/kernel.ts']);
    const out = read('app/kernel.ts') ?? '';
    expect(out).toContain("import { D1RateLimitStore, createKernel, rateLimit, type D1Like, type Kernel, type Router } from '@solobrand/http';");
    expect(out).toContain(
      [
        'export function appRoutes(r: Router): void {',
        '  // Your own routes (written by hand).',
        '  apiRoutes(r);',
        "  if (env['LEGACY'] === '1') {",
        "    r.get('/old', () => new Response('gone', { status: 410 }));",
        '  }',
        '  // The routes app.json generates (`sb generate`).',
        '  registerRoutes(r);',
        '}',
        '',
        'export function kernel(',
      ].join('\n'),
    );
    expect(out).toContain('    app,\n    routes: appRoutes,\n    middleware,\n');
    expect(out).not.toContain('routes: (r) =>');
  });

  it('routes: someFunction is wrapped; another shape or no kernel is left alone and told', async () => {
    const named = OLD.replace(/routes: \(router\) => \{[\s\S]*?\n {4}\},\n/, 'routes: registerRoutes,\n');
    expect(named).toContain('routes: registerRoutes,');
    const wrapped = await upgrade({ 'app/kernel.ts': named });
    expect(wrapped.read('app/kernel.ts')).toContain('export function appRoutes(router: Router): void {\n  registerRoutes(router);\n}\n');
    expect(wrapped.read('app/kernel.ts')).toContain('    routes: appRoutes,\n');
    const odd = OLD.replace('routes: (router) => {', 'routes: wire((router) => {').replace('      solobrandRoutes(router);\n    },', '      solobrandRoutes(router);\n    }),');
    const left = await upgrade({ 'app/kernel.ts': odd });
    expect(left.r.changed).toEqual([]);
    expect(left.logs.some((l) => l.includes('appRoutes') && l.includes('sb verify --strict'))).toBe(true);
    const none = await upgrade({ 'app.json': '{}' });
    expect(none.r.changed).toEqual([]);
    expect(none.logs.some((l) => l.includes('not found'))).toBe(true);
  });

  it("a module's write routes join the baseline (they exist, unlocked until now); app/routes' never do; one it cannot name is told", async () => {
    const app = readFileSync(join(CLI, '../../templates/app/app.json'), 'utf8').replace('{{app_name}}', 'shop').replace('{{framework_version}}', '0.2.7');
    const store = [
      "import { registerAppModule } from '../modules.js';",
      "import { checkout, importBatch, products } from './handlers.js';",
      "const ENDPOINT = '/api/solobrand/catalog-import';",
      "registerAppModule({ id: 'store', routes(router) { router.get('/api/store/products', products); router.post('/api/store/checkout', checkout); router.post(ENDPOINT, importBatch); } });",
      '',
    ].join('\n');
    // Already refused by verify --strict before 0.2.7: never baselined by this step.
    const hand = "import type { Router } from '@solobrand/http';\nimport { wipe } from './wipe.js';\nexport function apiRoutes(router: Router): void {\n  router.post('/api/wipe', wipe);\n}\n";
    const { r, read, logs } = await upgrade({
      'app.json': app,
      'app/kernel.ts': OLD,
      'app/store/index.ts': store,
      'app/routes/api.ts': hand,
      '.solobrand/actions-baseline.json': JSON.stringify({ version: 1, routes: ['POST /api/legacy'] }),
    });
    expect(r.changed.sort()).toEqual(['.solobrand/actions-baseline.json', 'app/kernel.ts']);
    expect(JSON.parse(read('.solobrand/actions-baseline.json') ?? '{}')).toEqual({ version: 1, routes: ['POST /api/legacy', 'POST /api/store/checkout'] });
    expect(logs.some((l) => l.includes('app/store/index.ts:4:') && l.includes('not baselined'))).toBe(true);
    // Twice: nothing new.
    const again = await upgrade({ 'app.json': app, 'app/kernel.ts': TEMPLATE, 'app/store/index.ts': store, '.solobrand/actions-baseline.json': read('.solobrand/actions-baseline.json') ?? '' });
    expect(again.r.changed).toEqual([]);
  });

  it("an app.json whose undone_by names a plugin's action is valid here too (0.2.8); a .js module is read", async () => {
    const spec = JSON.parse(readFileSync(join(CLI, '../../templates/app/app.json'), 'utf8').replace('{{app_name}}', 'shop').replace('{{framework_version}}', '0.2.8')) as { actions?: Record<string, unknown> };
    spec.actions = { ...(spec.actions ?? {}), 'store.import_products': { label: { es: 'Cargar', en: 'Load' }, description: { es: 'Cargar', en: 'Load' }, who: { user: true }, risk: 'review', undone_by: 'catalog.delete_product', route: 'POST /api/store/products/import' } };
    const { read, logs } = await upgrade({
      'app.json': JSON.stringify(spec),
      'plugins/shop.catalog/plugin.json': JSON.stringify({ id: 'shop.catalog', actions: { 'catalog.delete_product': { who: { user: true } } } }),
      'app/kernel.ts': TEMPLATE,
      'app/store/index.js': "registerAppModule({ id: 'store', routes(router) { router.post('/api/store/checkout', checkout); } });\n",
    });
    expect(logs.some((l) => l.includes('invalid'))).toBe(false);
    expect(JSON.parse(read('.solobrand/actions-baseline.json') ?? '{}')).toEqual({ version: 1, routes: ['POST /api/store/checkout'] });
  });
});
