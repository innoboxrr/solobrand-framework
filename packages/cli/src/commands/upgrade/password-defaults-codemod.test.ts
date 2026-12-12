/** The 0.1.24 codemod of @solobrand/cli: the old password defaults (12, common list) become the new ones (8, any password). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
// The template as of 0.1.61 (0.1.62 adds tokens.enabled with its own codemod).
const TEMPLATE = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/config-auth-0.1.61.ts.txt'), 'utf8');
const OLD_LINE = '  passwords: { minLength: 12, rejectCommon: true },';
/** config/auth.ts as sb new (or the 0.1.20 codemod) wrote it up to 0.1.23. */
const OLD = TEMPLATE.replace(/  \/\/ The framework's default: .*\n  passwords: \{ minLength: 8, rejectCommon: false \},/, OLD_LINE);
const P0120 = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/config-auth-0.1.19.ts.txt'), 'utf8');

const step = (version: string, module: string): CodemodStep => ({ package: '@solobrand/cli', version, module, dir: CLI });
const S0124 = step('0.1.24', './codemods/0.1.24-auth-password-defaults.mjs');

async function upgrade(files: Record<string, string>, from = '0.1.23', steps: CodemodStep[] = [S0124]): Promise<{ cwd: string; changed: readonly string[]; logs: string[] }> {
  const cwd = tempDir('sb-password-defaults-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps, from: () => from, to: '0.1.24', log: (m) => logs.push(m) });
  return { cwd, changed: r.changed, logs };
}

const read = (cwd: string): string => readFileSync(join(cwd, 'config/auth.ts'), 'utf8');

describe('codemod 0.1.24: the old password defaults become 8 / any password', () => {
  it('sb new before 0.1.24 had 12 / common list: the template sb new writes now has 8 / any', () => {
    expect(TEMPLATE).toContain('passwords: { minLength: 8, rejectCommon: false },');
    expect(TEMPLATE).not.toContain('minLength: 12');
    expect(OLD).toContain(OLD_LINE);
  });

  it('the 0.1.23 config (exactly the old defaults) becomes exactly the one sb new writes now', async () => {
    const r = await upgrade({ 'config/auth.ts': OLD });
    expect(r.changed).toEqual(['config/auth.ts']);
    expect(read(r.cwd)).toBe(TEMPLATE);
  });

  it('from 0.1.19, the 0.1.20 and 0.1.24 codemods together leave the template sb new writes now', async () => {
    const r = await upgrade({ 'config/auth.ts': P0120 }, '0.1.19', [step('0.1.20', './codemods/0.1.20-auth-password-policy.mjs'), S0124]);
    expect(read(r.cwd)).toBe(TEMPLATE);
  });

  it.each([
    ['a minLength of its own', OLD.replace(OLD_LINE, '  passwords: { minLength: 10, rejectCommon: true },')],
    ['rejectCommon of its own', OLD.replace(OLD_LINE, '  passwords: { minLength: 12, rejectCommon: false },')],
    ['a stricter policy', OLD.replace(OLD_LINE, '  passwords: { minLength: 16, rejectCommon: true },')],
    ['a computed value', OLD.replace(OLD_LINE, '  passwords: { minLength: MIN, rejectCommon: true },')],
  ])('%s, set by hand, is left alone', async (_, own) => {
    const r = await upgrade({ 'config/auth.ts': own });
    expect(r.changed).toEqual([]);
    expect(read(r.cwd)).toBe(own);
  });

  it('is idempotent', async () => {
    const r = await upgrade({ 'config/auth.ts': TEMPLATE });
    expect(r.changed).toEqual([]);
  });

  it('an app without config/auth.ts is left alone', async () => {
    const r = await upgrade({ 'app.json': '{}' });
    expect(r.changed).toEqual([]);
    expect(existsSync(join(r.cwd, 'config/auth.ts'))).toBe(false);
  });

  it('P24-144: from 0.1.20 or older (an sb that regenerates with its old generator) it says to run sb upgrade once more', async () => {
    expect((await upgrade({ 'config/auth.ts': OLD }, '0.1.20')).logs.join('\n')).toContain('npx sb upgrade');
    expect((await upgrade({ 'config/auth.ts': OLD }, '0.1.21')).logs.join('\n')).not.toContain('npx sb upgrade');
  });

  it('@solobrand/cli declares it for 0.1.24', () => {
    const pkg = JSON.parse(readFileSync(join(CLI, 'package.json'), 'utf8')) as { solobrand: { codemods: Record<string, string> } };
    expect(pkg.solobrand.codemods['0.1.24']).toBe('./codemods/0.1.24-auth-password-defaults.mjs');
  });
});
