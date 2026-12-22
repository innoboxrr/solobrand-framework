/** The 0.1.42 codemod of @solobrand/cli: pluginsProvider checks the SoloBrand services linked to the app (P24-114). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
// The template as it stood up to 0.2.4 (after it, new apps also mount their automations).
const TEMPLATE = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/bootstrap-app-0.2.4.ts.txt'), 'utf8');
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/bootstrap-app-0.1.41.ts.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.42', module: './codemods/0.1.42-plugins-linked-services.mjs', dir: CLI };
const PATH = 'bootstrap/app.ts';

async function upgrade(text: string | null): Promise<{ text: string | null; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-linked-services-');
  writeFiles(cwd, text === null ? { 'app.json': '{}' } : { [PATH]: text });
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.41', to: '0.1.42', log: (m) => logs.push(m) });
  let out: string | null = null;
  try {
    out = readFileSync(join(cwd, PATH), 'utf8');
  } catch {
    out = null;
  }
  return { text: out, changed: r.changed, logs };
}

describe('codemod 0.1.42: pluginsProvider checks the linked services', () => {
  it('the 0.1.41 template becomes exactly the 0.2.4 template; twice changes nothing', async () => {
    expect(OLD).not.toContain('linkedServices');
    const r = await upgrade(OLD);
    expect(r.changed).toEqual([PATH]);
    expect(r.text).toBe(TEMPLATE);
    const again = await upgrade(TEMPLATE);
    expect(again.changed).toEqual([]);
    expect(again.text).toBe(TEMPLATE);
  });

  it('an app with its own options keeps them; an existing services import gains the name', async () => {
    const own = OLD.replace("adminMiddleware: ['auth'] })", "adminMiddleware: ['auth', 'verified'], prefix: '/api/modulos' })").replace(
      "import { pluginsProvider } from '@solobrand/plugins';\n",
      "import { pluginsProvider } from '@solobrand/plugins';\nimport { pluginServices } from '@solobrand/plugins/services';\n",
    );
    const r = await upgrade(own);
    expect(r.text).toContain("pluginsProvider({ set: plugins, authorize: isManager, adminMiddleware: ['auth', 'verified'], prefix: '/api/modulos', linkedServices: platformLinkedServices }),");
    expect(r.text).toContain("import { pluginServices, platformLinkedServices } from '@solobrand/plugins/services';");
  });

  it('leaves alone, with a log line, what does not fit; no bootstrap or no plugins is nothing to do', async () => {
    const multi = OLD.replace("pluginsProvider({ set: plugins, authorize: isManager, adminMiddleware: ['auth'] }),", "pluginsProvider({\n      set: plugins,\n    }),");
    const r = await upgrade(multi);
    expect(r.changed).toEqual([]);
    expect(r.logs.join('\n')).toContain('by hand');
    expect((await upgrade(OLD.replace(/platformProvider\(/g, 'ownPlatform('))).changed).toEqual([]);
    expect((await upgrade(null)).logs.join('\n')).toContain('not found');
    expect((await upgrade("export const x = 1;\n")).logs.join('\n')).toContain('no pluginsProvider');
  });
});
