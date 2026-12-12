/** The 0.1.20 codemod of @solobrand/cli: config/auth.ts gets passwords.rejectCommon (the app's password policy). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const MODULE = './codemods/0.1.20-auth-password-policy.mjs';
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/config-auth-0.1.19.ts.txt'), 'utf8');
// The template as of 0.1.61 (0.1.62 adds tokens.enabled with its own codemod).
const TEMPLATE = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/config-auth-0.1.61.ts.txt'), 'utf8');
/** What sb new wrote from 0.1.20 to 0.1.23 (0.1.24 moved the defaults to 8 / any password). */
const TEMPLATE_0_1_23 = TEMPLATE.replace(/  \/\/ The framework's default: .*\n  passwords: \{ minLength: 8, rejectCommon: false \},/, '  passwords: { minLength: 12, rejectCommon: true },');

const step: CodemodStep = { package: '@solobrand/cli', version: '0.1.20', module: MODULE, dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ cwd: string; changed: readonly string[] }> {
  const cwd = tempDir('sb-auth-config-');
  writeFiles(cwd, files);
  const r = await runCodemods({ cwd, steps: [step], from: () => '0.1.19', to: '0.1.20' });
  return { cwd, changed: r.changed };
}

describe('codemod 0.1.20: config/auth.ts declares passwords.rejectCommon', () => {
  it('the 0.1.19 template becomes exactly the one sb new wrote in 0.1.20', async () => {
    expect(TEMPLATE_0_1_23).not.toBe(TEMPLATE);
    const r = await upgrade({ 'config/auth.ts': OLD });
    expect(r.changed).toEqual(['config/auth.ts']);
    expect(readFileSync(join(r.cwd, 'config/auth.ts'), 'utf8')).toBe(TEMPLATE_0_1_23);
  });

  it("keeps the app's own minLength and its other changes", async () => {
    const own = OLD.replace('passwords: { minLength: 12 },', 'passwords: { minLength: 8 },').replace('maxAttempts: 5,', 'maxAttempts: 3,');
    const r = await upgrade({ 'config/auth.ts': own });
    const out = readFileSync(join(r.cwd, 'config/auth.ts'), 'utf8');
    expect(out).toContain('passwords: { minLength: 8, rejectCommon: true },');
    expect(out).toContain('rejectCommon: z.boolean(),');
    expect(out).toContain('maxAttempts: 3,');
  });

  it('is idempotent', async () => {
    const r = await upgrade({ 'config/auth.ts': TEMPLATE_0_1_23 });
    expect(r.changed).toEqual([]);
  });

  it('a config it cannot patch is left alone, with UPGRADE-0.1.20.md saying what to add', async () => {
    const odd = OLD.replace('passwords: { minLength: 12 },', 'passwords: { minLength: MIN },');
    const r = await upgrade({ 'config/auth.ts': odd });
    expect(r.changed).toEqual(['UPGRADE-0.1.20.md']);
    expect(readFileSync(join(r.cwd, 'config/auth.ts'), 'utf8')).toBe(odd);
    expect(readFileSync(join(r.cwd, 'UPGRADE-0.1.20.md'), 'utf8')).toContain('rejectCommon: z.boolean(),');
  });

  it('an app without config/auth.ts is left alone', async () => {
    const r = await upgrade({ 'app.json': '{}' });
    expect(r.changed).toEqual([]);
    expect(existsSync(join(r.cwd, 'UPGRADE-0.1.20.md'))).toBe(false);
  });
});
