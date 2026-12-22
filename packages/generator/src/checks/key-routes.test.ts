/** P26-22-F2 (SB·6): `auth:token` with no scope takes any key; and actions no assistant can see are said out loud. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AppSpec, Manifest } from '../contracts.js';
import { MANIFEST_PATH } from '../contracts.js';
import { generate } from '../engine/index.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest } from '../manifest/manifest.js';
import { declareScopes } from '../spec/scopes.js';
import { verify } from './checks.js';
import { checkSemantics } from './semantic.js';

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const text = read('../../fixtures/bookings.app.json');

async function app(source = text) {
  const fs = memoryFileSystem();
  const spec = JSON.parse(source) as AppSpec;
  await generate(spec, fs, { root: '' });
  fs.files.set('app.json', source);
  fs.files.set('app/kernel.ts', read('../../../../templates/app/app/kernel.ts'));
  fs.files.set('src/worker.ts', read('../../../../templates/app/src/worker.ts'));
  return { fs, spec, manifest: parseManifest(fs.files.get(MANIFEST_PATH) ?? null) as Manifest };
}

describe('key_route_unscoped', () => {
  it.each([
    ["r.get('/api/x', list).middleware('auth:token');", ['GET /api/x']],
    ["r.get('/api/x', list).name('x').middleware('auth:token');", ['GET /api/x']],
    ["r.group({ prefix: '/api', middleware: ['auth:token'] }, (g) => { g.get('/a', a); g.get('/b', b).middleware('scope:b:read'); });", ['GET /api/a']],
    ["r.get('/api/x', list).middleware('auth:token', 'scope:x:read');", []],
    ["r.get('/api/x', list).middleware('scope:x:read').name('x').middleware('auth:token');", []],
    ["r.group({ middleware: ['auth:token', 'scope:x:read'] }, (g) => g.get('/api/x', list));", []],
    ["r.group({ middleware: ['auth'] }, (g) => g.get('/api/x', list));", []],
  ])('%s', async (body, routes) => {
    const { fs, spec, manifest } = await app();
    fs.files.set('app/routes/keys.ts', `// @a-mano\nimport type { Router } from '@solobrand/http';\nexport function keys(r: Router): void {\n  ${body}\n}\n`);
    const strict = (await checkSemantics(fs, '', spec, manifest, { strict: true })).filter((f) => f.kind === 'key_route_unscoped');
    expect([...new Set(strict.map((f) => f.params['route']))]).toEqual(routes);
    expect(strict.every((f) => f.advisory !== true)).toBe(true);
  });

  it("a plugin's routes too", async () => {
    const { fs, spec, manifest } = await app();
    fs.files.set('plugins/acme.orders/app/index.ts', "export default { routes(r) { r.get('/api/orders/feed', feed).middleware('auth:token'); } };\n");
    const found = (await checkSemantics(fs, '', spec, manifest, { strict: true })).filter((f) => f.kind === 'key_route_unscoped');
    expect(found.map((f) => [f.path, f.params['route']])).toEqual([['plugins/acme.orders/app/index.ts', 'GET /api/orders/feed']]);
  });
});

describe('action_without_scope', () => {
  const bare = (): string => {
    const spec = JSON.parse(text) as { auth: Record<string, unknown>; models: Record<string, { policy?: Record<string, unknown> }> };
    spec.auth['api_tokens'] = false;
    for (const m of Object.values(spec.models)) delete m.policy?.['scopes'];
    return JSON.stringify(spec, null, 2);
  };
  const found = async (source: string, doors?: string) => {
    const { fs } = await app(source);
    if (doors !== undefined) fs.files.set('app/routes/solobrand.ts', doors);
    return (await verify(fs, '')).filter((f) => f.kind === 'action_without_scope');
  };

  it('one advisory line while the app mounts its MCP and has actions waiting; none once they are declared', async () => {
    const doors = read('../../../../templates/app/app/routes/solobrand.ts');
    const waiting = declareScopes(bare()).added.length;
    expect(waiting).toBeGreaterThan(0);
    expect(await found(bare(), doors)).toMatchObject([{ path: 'app.json', advisory: true, params: { count: waiting } }]);
    expect(await found(bare())).toEqual([]);
    expect(await found(declareScopes(bare()).text, doors)).toEqual([]);
  });
});
