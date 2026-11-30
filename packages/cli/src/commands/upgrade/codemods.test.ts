/** The one codemod runner (P24-68): the guarantees the old reference runner had, now in `sb upgrade`. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { CodemodFailed, LEDGER, runCodemods, stepId, type CodemodStep } from './codemods.js';

const RENAME = "export default async (api) => { for (const f of await api.files(/\\.ts$/)) { const s = await api.read(f); const n = s.replaceAll('gate(', 'policy('); if (n !== s) await api.write(f, n); } };";

function setup(module: string, files: Readonly<Record<string, string>> = {}): { cwd: string; step: CodemodStep } {
  const cwd = tempDir('sb-codemod-');
  writeFiles(cwd, {
    'app/a.ts': 'gate(1);\n',
    'node_modules/x/a.ts': 'gate(1);\n',
    'dist/a.ts': 'gate(1);\n',
    'node_modules/@solobrand/core/c.mjs': module,
    ...files,
  });
  return { cwd, step: { package: '@solobrand/core', version: '0.2.0', module: './c.mjs', dir: join(cwd, 'node_modules/@solobrand/core') } };
}

const run = (cwd: string, steps: CodemodStep[], dryRun = false) => runCodemods({ cwd, steps, from: () => '0.1.0', to: '0.2.0', dryRun });

describe('runCodemods', () => {
  it('applies a codemod, records it in the ledger and never runs it twice', async () => {
    const { cwd, step } = setup(RENAME);
    const first = await run(cwd, [step]);
    expect(first).toEqual({ ran: [stepId(step)], skipped: [], changed: ['app/a.ts'] });
    expect(readFileSync(join(cwd, 'app/a.ts'), 'utf8')).toBe('policy(1);\n');
    expect(JSON.parse(readFileSync(join(cwd, LEDGER), 'utf8')).applied[0].id).toBe(stepId(step));
    const again = await run(cwd, [step]);
    expect(again).toEqual({ ran: [], skipped: [stepId(step)], changed: [] });
  });

  it('never lists node_modules or dist; a dry run writes nothing, not even the ledger', async () => {
    const { cwd, step } = setup(RENAME);
    const r = await run(cwd, [step], true);
    expect(r.changed).toEqual(['app/a.ts']);
    expect(readFileSync(join(cwd, 'app/a.ts'), 'utf8')).toBe('gate(1);\n');
    expect(readFileSync(join(cwd, 'node_modules/x/a.ts'), 'utf8')).toBe('gate(1);\n');
    expect(existsSync(join(cwd, LEDGER))).toBe(false);
  });

  it('all or nothing: a codemod that throws after writing leaves the app untouched and unrecorded', async () => {
    const { cwd, step } = setup("export default async (api) => { await api.write('app/a.ts', 'changed'); throw new Error('boom'); };");
    await expect(run(cwd, [step])).rejects.toBeInstanceOf(CodemodFailed);
    expect(readFileSync(join(cwd, 'app/a.ts'), 'utf8')).toBe('gate(1);\n');
    expect(existsSync(join(cwd, LEDGER))).toBe(false);
  });

  it('refuses a write or a read outside the app', async () => {
    for (const body of ["await api.write('../outside.txt', 'x');", "await api.read('../../etc/hosts');"]) {
      const { cwd, step } = setup(`export default async (api) => { ${body} };`);
      await expect(run(cwd, [step])).rejects.toBeInstanceOf(CodemodFailed);
      expect(existsSync(join(cwd, '../outside.txt'))).toBe(false);
    }
  });

  it('gives the codemod the upgrade it belongs to', async () => {
    const { cwd, step } = setup("export default async (api) => { await api.write('seen.json', JSON.stringify({ from: api.from, to: api.to, version: api.version, dryRun: api.dryRun })); };");
    await run(cwd, [step]);
    expect(JSON.parse(readFileSync(join(cwd, 'seen.json'), 'utf8'))).toEqual({ from: '0.1.0', to: '0.2.0', version: '0.2.0', dryRun: false });
  });
});
