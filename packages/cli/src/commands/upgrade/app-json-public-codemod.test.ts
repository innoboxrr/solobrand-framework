/** The 0.1.52 codemod of @solobrand/cli: app.json declares the template's GET /api/health public (P24-180). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TPL = join(CLI, '../../templates/app');
// The template's app.json as it stood before 0.2.0 (which adds the doors' routes by its own template change).
const TEMPLATE = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/app-json-0.1.71.json.txt'), 'utf8');
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/app-json-0.1.49.json.txt'), 'utf8');
const ROUTES = readFileSync(join(TPL, 'app/routes/api.ts'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.52', module: './codemods/0.1.52-app-json-public.mjs', dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ text: string; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-app-json-public-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.51', to: '0.1.52', log: (m) => logs.push(m) });
  return { text: readFileSync(join(cwd, 'app.json'), 'utf8'), changed: r.changed, logs };
}

describe('codemod 0.1.52: app.json lists the template health route as public', () => {
  it('the 0.1.49 template app.json becomes exactly the one sb new writes now; twice changes nothing', async () => {
    expect(OLD).not.toContain('"public"');
    const r = await upgrade({ 'app.json': OLD, 'app/routes/api.ts': ROUTES });
    expect(r.changed).toEqual(['app.json']);
    expect(r.text).toBe(TEMPLATE);
    const again = await upgrade({ 'app.json': TEMPLATE, 'app/routes/api.ts': ROUTES });
    expect(again.changed).toEqual([]);
    expect(again.logs.join('\n')).toContain('already lists');
  });

  it('an app.json that already has "public", or an app without the template health route, is left alone', async () => {
    const own = OLD.replace('"models": {}', '"public": { "routes": ["POST /api/hooks"] },\n  "models": {}');
    const r = await upgrade({ 'app.json': own, 'app/routes/api.ts': ROUTES });
    expect(r.changed).toEqual([]);
    expect(r.logs.join('\n')).toContain('by hand');
    expect((await upgrade({ 'app.json': OLD, 'app/routes/api.ts': "export function apiRoutes() {}\n" })).changed).toEqual([]);
  });
});
