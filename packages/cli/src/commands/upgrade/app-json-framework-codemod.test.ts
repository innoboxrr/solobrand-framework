/** The 0.1.31 codemod: app.json's framework follows an upgrade run by an older sb (H-12, seen in sb-app-1 0.1.26 → 0.1.29). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.31', module: './codemods/0.1.31-app-json-framework.mjs', dir: CLI };

async function upgrade(appJson: string | null, to = '0.1.31'): Promise<{ text: string | null; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-app-json-framework-');
  writeFiles(cwd, appJson === null ? { 'package.json': '{}' } : { 'app.json': appJson });
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.26', to, log: (m) => logs.push(m) });
  let text: string | null = null;
  try {
    text = readFileSync(join(cwd, 'app.json'), 'utf8');
  } catch {
    text = null;
  }
  return { text, changed: r.changed, logs };
}

describe('codemod 0.1.31: app.json "framework" follows the upgrade', () => {
  it('"^0.1.3" becomes "^<target>", the rest of the bytes kept; a later target is used as is', async () => {
    const old = '{\n  "app": "real-estate",\n  "framework": "^0.1.3",\n  "locales": ["es", "en"]\n}\n';
    const r = await upgrade(old);
    expect(r.changed).toEqual(['app.json']);
    expect(r.text).toBe(old.replace('"^0.1.3"', '"^0.1.31"'));
    expect((await upgrade(old, '0.1.40')).text).toContain('"framework": "^0.1.40"');
    expect((await upgrade('{"framework":"~0.1.20"}')).text).toBe('{"framework":"^0.1.31"}');
  });

  it('an equal or newer range, an odd one, no key, bad JSON, no app.json: left alone', async () => {
    for (const json of ['{"framework":"^0.1.31"}', '{"framework":"^0.2.0"}', '{"framework":"*"}', '{"framework":">=0.1 <0.2"}', '{"app":"x"}', '{ nope']) {
      const r = await upgrade(json);
      expect(r.changed).toEqual([]);
      expect(r.text).toBe(json);
    }
    expect((await upgrade(null)).logs.join('\n')).toMatch(/not found/);
  });
});
