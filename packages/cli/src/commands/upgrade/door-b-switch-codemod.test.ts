/** The 0.2.5 codemod of @solobrand/cli: door A mounts the operations of door B's switch (found by 7.32). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/solobrand-0.2.4.ts.txt'), 'utf8');
// What the template's door A says now (its door B may carry more, like OAuth, that other codemods bring).
const NOW = OLD.replace("import { appMcp } from '@solobrand/mcp/runtime';", "import { appMcp, mcpSettingsOperations } from '@solobrand/mcp/runtime';").replace(
  'const doorA = solobrandActions({ actions: catalog, actor: manager });',
  "// `operations`: how SoloBrand's console reads and moves door B's switch and its credit caps.\nconst doorA = solobrandActions({ actions: catalog, actor: manager, operations: mcpSettingsOperations() });",
);
const TEMPLATE = readFileSync(join(CLI, '../../templates/app/app/routes/solobrand.ts'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.5', module: './codemods/0.2.5-door-b-switch.mjs', dir: CLI };

async function upgrade(files: Record<string, string>) {
  const cwd = tempDir('sb-switch-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.2.4', to: '0.2.5', log: (m) => logs.push(m) });
  const read = (p: string): string | null => (existsSync(join(cwd, p)) ? readFileSync(join(cwd, p), 'utf8') : null);
  return { r, logs, read };
}

describe('codemod 0.2.5: door B switch', () => {
  it('an app sb new 0.2.0–0.2.4 wrote gets exactly the template of now; twice changes nothing', async () => {
    const { r, read } = await upgrade({ 'app/routes/solobrand.ts': OLD });
    expect(r.changed).toEqual(['app/routes/solobrand.ts']);
    expect(read('app/routes/solobrand.ts')).toBe(NOW);
    // The same two lines the template has.
    expect(TEMPLATE).toContain("import { appMcp, mcpSettingsOperations } from '@solobrand/mcp/runtime';");
    // Since then with the assistant's beside them; the codemod sees them there and leaves that shape alone.
    expect(TEMPLATE).toMatch(/const doorA = solobrandActions\(\{[^\n]*operations: \{ \.\.\.mcpSettingsOperations\(\), /);
    expect((await upgrade({ 'app/routes/solobrand.ts': TEMPLATE })).r.changed).toEqual([]);
    const again = await upgrade({ 'app/routes/solobrand.ts': NOW });
    expect(again.r.changed).toEqual([]);
  });

  it('another shape is left alone and told; an app without doors has nothing to do', async () => {
    const custom = OLD.replace('const doorA = solobrandActions({ actions: catalog, actor: manager });', 'const doorA = solobrandActions({ actions: catalog, actor: owner });');
    const mine = await upgrade({ 'app/routes/solobrand.ts': custom });
    expect(mine.r.changed).toEqual([]);
    expect(mine.logs.some((l) => l.includes('mcpSettingsOperations') && l.includes('by hand'))).toBe(true);
    const none = await upgrade({ 'app.json': '{}' });
    expect(none.r.changed).toEqual([]);
  });
});
