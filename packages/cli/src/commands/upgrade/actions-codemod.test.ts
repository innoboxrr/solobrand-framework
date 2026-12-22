/** The 0.2.0 codemod of @solobrand/cli (M12): an existing app joins the actions without changing what it does. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TEMPLATE_WORKER = readFileSync(join(CLI, '../../templates/app/src/worker.ts'), 'utf8');
const OLD_WORKER = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/worker-0.1.71.ts.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.0', module: './codemods/0.2.0-actions.mjs', dir: CLI };

const APP_JSON = JSON.stringify({ app: 'shop', models: { Note: { fields: { body: 'text' }, policy: { owner: 'user_id' } } } });
const PKG = JSON.stringify({ name: 'shop', dependencies: { '@solobrand/core': '0.1.71', '@solobrand/http': '0.1.71' } }, null, 2);
const HAND_ROUTES = `// @a-mano
import { screenAction } from '@solobrand/actions';
export function apiRoutes(router: any): void {
  router.group({ prefix: '/api', middleware: ['auth'] }, (r: any) => {
    r.get('/reports', list);
    r.post('/reports/rebuild', rebuild);
    r.delete('/cache', clear);
    r.post('/notes/:id/pin', screenAction(PinNote));
    r.post(PATH, computed);
  });
}
`;

async function upgrade(files: Record<string, string>) {
  const cwd = tempDir('sb-actions-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.71', to: '0.2.0', log: (m) => logs.push(m) });
  const read = (p: string): string | null => (existsSync(join(cwd, p)) ? readFileSync(join(cwd, p), 'utf8') : null);
  return { r, logs, read, cwd };
}

describe('codemod 0.2.0: actions', () => {
  it('adds the dependency, the daily purge (exactly the template) and the baseline of write routes that are not actions', async () => {
    const { r, read, logs } = await upgrade({ 'package.json': PKG, 'src/worker.ts': OLD_WORKER, 'app.json': APP_JSON, 'app/routes/api.ts': HAND_ROUTES });
    expect([...r.changed].sort()).toEqual(['.solobrand/actions-baseline.json', 'package.json', 'src/worker.ts']);
    expect(JSON.parse(read('package.json') ?? '{}').dependencies['@solobrand/actions']).toBe('0.1.71');
    expect(read('src/worker.ts')).toBe(TEMPLATE_WORKER);
    // Only literal write routes that are not actions; the screenAction route and the read are not listed.
    expect(JSON.parse(read('.solobrand/actions-baseline.json') ?? '{}')).toEqual({ version: 1, routes: ['DELETE /api/cache', 'POST /api/reports/rebuild'] });
    // A computed path cannot be baselined: said, never silently allowed.
    expect(logs.some((l) => l.includes('app/routes/api.ts') && l.includes('not baselined'))).toBe(true);
  });

  it('the baseline also holds the write routes a plugin registers (what the contract test mounts), and nothing else of its code', async () => {
    const plugin = `export default {
  routes: (router: any) => {
    router.group({ prefix: '/api/buyer/orders' }, (r: any) => {
      r.get('/', list);
      r.post('/', placeOrder);
      r.post('/:id/pay', payOrder);
    });
  },
};
export async function upload(ctx: any, name: string): Promise<void> {
  await storageOf(ctx).put('pdf/' + name, bytes, {});
}
`;
    const { read, logs } = await upgrade({ 'package.json': PKG, 'src/worker.ts': OLD_WORKER, 'app.json': APP_JSON, 'plugins/acme.orders/app/index.ts': plugin });
    expect(JSON.parse(read('.solobrand/actions-baseline.json') ?? '{}')).toEqual({ version: 1, routes: ['POST /api/buyer/orders', 'POST /api/buyer/orders/:id/pay'] });
    expect(logs.some((l) => l.includes('not baselined'))).toBe(false);
  });

  it('is registered again under 0.2.1, so an app the 0.2.0 run failed on gets it (same module, idempotent)', () => {
    const codemods = (JSON.parse(readFileSync(join(CLI, 'package.json'), 'utf8')) as { solobrand: { codemods: Record<string, string> } }).solobrand.codemods;
    expect(codemods['0.2.1']).toBe(codemods['0.2.0']);
  });

  it('never touches an existing baseline (it only shrinks), and twice changes nothing', async () => {
    const first = await upgrade({ 'package.json': PKG, 'src/worker.ts': OLD_WORKER, 'app.json': APP_JSON, 'app/routes/api.ts': HAND_ROUTES, '.solobrand/actions-baseline.json': '{ "version": 1, "routes": [] }\n' });
    expect(first.read('.solobrand/actions-baseline.json')).toBe('{ "version": 1, "routes": [] }\n');
    const again = await upgrade({ 'package.json': first.read('package.json') ?? '', 'src/worker.ts': first.read('src/worker.ts') ?? '', 'app.json': APP_JSON, '.solobrand/actions-baseline.json': '{ "version": 1, "routes": [] }\n' });
    expect(again.r.changed).toEqual([]);
  });

  it('a worker that is not the shape sb new wrote is left alone and the app is told', async () => {
    const { r, logs } = await upgrade({ 'package.json': PKG, 'src/worker.ts': 'export default {};\n', 'app.json': APP_JSON });
    expect(r.changed).not.toContain('src/worker.ts');
    expect(logs.some((l) => l.includes('pruneActions(app)'))).toBe(true);
  });

  it('an invalid app.json writes no baseline (the next upgrade does), and the door B is not switched on', async () => {
    const { read, logs } = await upgrade({ 'package.json': PKG, 'app.json': '{ nope' });
    expect(read('.solobrand/actions-baseline.json')).toBeNull();
    expect(logs.some((l) => l.includes('app.json'))).toBe(true);
    expect(read('package.json')).not.toContain('mcp');
  });
});

describe('codemod 0.2.0: managers need a verified e-mail (SB·6b)', () => {
  const OLD = "    gate.define('team.manage', (user) => user.via === 'session' && managers.has(user.email.toLowerCase()));\n";
  it('patches the line sb new wrote; twice changes nothing; another shape is left alone and told', async () => {
    const first = await upgrade({ 'app/providers/AuthServiceProvider.ts': `x\n${OLD}y\n`, 'app.json': '{ nope' });
    expect(first.read('app/providers/AuthServiceProvider.ts')).toContain("user.emailVerifiedAt !== null && managers.has(");
    const again = await upgrade({ 'app/providers/AuthServiceProvider.ts': first.read('app/providers/AuthServiceProvider.ts') ?? '', 'app.json': '{ nope' });
    expect(again.r.changed).toEqual([]);
    const custom = await upgrade({ 'app/providers/AuthServiceProvider.ts': "gate.define('team.manage', () => true);\n", 'app.json': '{ nope' });
    expect(custom.r.changed).toEqual([]);
    expect(custom.logs.some((l) => l.includes('security'))).toBe(true);
  });
});
