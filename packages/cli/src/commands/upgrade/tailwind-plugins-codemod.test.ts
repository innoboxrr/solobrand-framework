/** The 0.1.27 codemod of @solobrand/cli: Tailwind also scans plugins/*\/web and themes/*\/web (P24-131). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TEMPLATE = readFileSync(join(CLI, '../../templates/app/web/tailwind.config.ts'), 'utf8');
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/tailwind-config-0.1.26.ts.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.27', module: './codemods/0.1.27-tailwind-plugins.mjs', dir: CLI };
const PATH = 'web/tailwind.config.ts';

async function upgrade(files: Record<string, string>): Promise<{ cwd: string; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-tailwind-plugins-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.26', to: '0.1.27', log: (m) => logs.push(m) });
  return { cwd, changed: r.changed, logs };
}

const globs = (source: string): string[] => [...source.matchAll(/'([^']*\*[^']*)'/g)].map((m) => m[1] ?? '');

describe('codemod 0.1.27: Tailwind scans the screens of plugins and themes', () => {
  it('sb new now writes the plugin and theme globs; the 0.1.26 template had neither', () => {
    expect(globs(TEMPLATE)).toContain('../plugins/*/web/**/*.{ts,tsx}');
    expect(globs(TEMPLATE)).toContain('../themes/*/web/**/*.{ts,tsx}');
    expect(OLD).not.toContain('plugins/');
  });

  it('the 0.1.26 config ends up scanning exactly what sb new scans now', async () => {
    const r = await upgrade({ [PATH]: OLD });
    expect(r.changed).toEqual([PATH]);
    const next = readFileSync(join(r.cwd, PATH), 'utf8');
    expect(globs(next)).toEqual(globs(TEMPLATE));
    // Still a valid array: one comma between entries, none doubled.
    expect(next).not.toMatch(/,\s*,/);
  });

  it('a src glob last in its array gets no trailing comma', async () => {
    const r = await upgrade({ [PATH]: "export default { content: ['./index.html', './src/**/*.{ts,tsx}'] };\n" });
    expect(readFileSync(join(r.cwd, PATH), 'utf8')).toBe(
      "export default { content: ['./index.html', './src/**/*.{ts,tsx}', '../plugins/*/web/**/*.{ts,tsx}', '../themes/*/web/**/*.{ts,tsx}'] };\n",
    );
  });

  it('leaves alone a config that already scans plugins, or has no src glob; runs twice without change', async () => {
    const own = "export default { content: ['./src/**/*.tsx', '../plugins/**/*.tsx'] };\n";
    const r = await upgrade({ [PATH]: own });
    expect(r.changed).toEqual([]);
    expect(r.logs.join('\n')).toMatch(/left as it is/);
    const once = await upgrade({ [PATH]: OLD });
    const twice = await upgrade({ [PATH]: readFileSync(join(once.cwd, PATH), 'utf8') });
    expect(twice.changed).toEqual([]);
  });

  it('an app without web/tailwind.config does nothing', async () => {
    const r = await upgrade({ 'app.json': '{}' });
    expect(r.changed).toEqual([]);
    expect(r.logs.join('\n')).toMatch(/not found/);
  });
});
