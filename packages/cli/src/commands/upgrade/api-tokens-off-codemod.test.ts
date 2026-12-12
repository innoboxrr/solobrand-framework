/** The 0.1.62 codemod of @solobrand/cli: config/auth.ts takes tokens.enabled from app.json (P24-249). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TPL = join(CLI, '../../templates/app/config/auth.ts');
const OLD = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/config-auth-0.1.61.ts.txt'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.1.62', module: './codemods/0.1.62-api-tokens-off.mjs', dir: CLI };

async function upgrade(source: string): Promise<{ out: string; changed: readonly string[] }> {
  const cwd = tempDir('sb-api-tokens-off-');
  writeFiles(cwd, { 'config/auth.ts': source });
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.1.61', to: '0.1.62', log: () => undefined });
  return { out: readFileSync(join(cwd, 'config/auth.ts'), 'utf8'), changed: r.changed };
}

describe('codemod 0.1.62: API tokens only when app.json declares them', () => {
  it('the 0.1.61 config/auth.ts becomes exactly the template; twice changes nothing', async () => {
    const r = await upgrade(OLD);
    expect(r.changed).toEqual(['config/auth.ts']);
    expect(r.out).toBe(readFileSync(TPL, 'utf8'));
    expect((await upgrade(r.out)).changed).toEqual([]);
  });

  it('an app that edited other lines still gets enabled; one that no longer has the lines is left alone', async () => {
    const edited = OLD.replace("registration: declared.registration ?? 'open',", "registration: 'invite',");
    const r = await upgrade(edited);
    expect(r.out).toContain('enabled: declared.api_tokens !== undefined && declared.api_tokens !== false, scopes: declaredScopes,');
    expect(r.out).toContain('    enabled: z.boolean(),\n');
    const custom = OLD.replace('  tokens: { scopes: declaredScopes,', '  tokens: { scopes: ["a:b"],');
    expect((await upgrade(custom)).changed).toEqual([]);
  });
});
