/** The 0.1.61 codemod of @solobrand/cli: zod without its eval probe in the browser (CSP). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TPL = join(CLI, '../../templates/app/web/src');
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/main-0.1.60.tsx.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.61', module: './codemods/0.1.61-zod-jitless.mjs', dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ cwd: string; changed: readonly string[] }> {
  const cwd = tempDir('sb-zod-jitless-');
  writeFiles(cwd, files);
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.60', to: '0.1.61', log: () => undefined });
  return { cwd, changed: r.changed };
}

describe('codemod 0.1.61: zod without its eval probe', () => {
  it('the 0.1.60 main.tsx becomes exactly the template, with zod-config.ts; twice changes nothing', async () => {
    const r = await upgrade({ 'web/src/main.tsx': OLD });
    expect([...r.changed].sort()).toEqual(['web/src/main.tsx', 'web/src/zod-config.ts']);
    expect(readFileSync(join(r.cwd, 'web/src/main.tsx'), 'utf8')).toBe(readFileSync(join(TPL, 'main.tsx'), 'utf8'));
    expect(readFileSync(join(r.cwd, 'web/src/zod-config.ts'), 'utf8')).toBe(readFileSync(join(TPL, 'zod-config.ts'), 'utf8'));
    const again = await upgrade({ 'web/src/main.tsx': readFileSync(join(TPL, 'main.tsx'), 'utf8') });
    expect(again.changed).toEqual([]);
  });

  it('an app that already sets jitless itself is left alone', async () => {
    const own = "import { z } from 'zod';\nz.config({ jitless: true });\n" + OLD;
    const r = await upgrade({ 'web/src/main.tsx': own });
    expect(r.changed).toEqual([]);
    expect(existsSync(join(r.cwd, 'web/src/zod-config.ts'))).toBe(false);
  });
});
