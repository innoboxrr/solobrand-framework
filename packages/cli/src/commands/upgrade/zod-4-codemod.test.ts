/** The 0.1.59 codemod of @solobrand/cli: the app's package.json moves to zod 4 (GHSA-mrhx-c7xc-m3w5). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TEMPLATE = readFileSync(join(CLI, '../../templates/app/package.json'), 'utf8');
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/package-json-0.1.58.json.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.59', module: './codemods/0.1.59-zod-4.mjs', dir: CLI };

async function upgrade(text: string): Promise<{ text: string; changed: readonly string[] }> {
  const cwd = tempDir('sb-zod-4-');
  writeFiles(cwd, { 'package.json': text });
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.58', to: '0.1.59', log: () => undefined });
  return { text: readFileSync(join(cwd, 'package.json'), 'utf8'), changed: r.changed };
}

describe('codemod 0.1.59: zod 4', () => {
  it('the 0.1.58 template package.json gets the zod of the template sb new writes now, nothing else; twice changes nothing', async () => {
    const r = await upgrade(OLD);
    expect(r.changed).toEqual(['package.json']);
    expect(TEMPLATE).toContain('"zod": "^4.6.7"');
    expect(r.text).toBe(OLD.replace('"zod": "^3.24.1"', '"zod": "^4.6.7"'));
    expect((await upgrade(r.text)).changed).toEqual([]);
  });

  it('a devDependency on zod 3 moves too; an app without zod is left alone', async () => {
    const r = await upgrade('{\n  "devDependencies": { "zod": "~3.22.0" }\n}\n');
    expect(r.text).toBe('{\n  "devDependencies": { "zod": "^4.6.7" }\n}\n');
    expect((await upgrade('{ "dependencies": { "react": "^18" } }\n')).changed).toEqual([]);
  });
});
