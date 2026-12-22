/** The 0.2.15 codemod of @solobrand/cli: the workflow that deletes claude/* branches merged into main. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const PATH = '.github/workflows/clean-merged-branches.yml';
const TEMPLATE = readFileSync(join(CLI, '../../templates/app', PATH), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.15', module: './codemods/0.2.15-clean-branches.mjs', dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ cwd: string; changed: readonly string[] }> {
  const cwd = tempDir('sb-clean-branches-');
  writeFiles(cwd, { 'app.json': '{}', ...files });
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.2.14', to: '0.2.15', log: () => undefined });
  return { cwd, changed: r.changed };
}

describe('codemod 0.2.15: clean merged branches', () => {
  it('adds exactly the template\'s workflow; twice changes nothing', async () => {
    const r = await upgrade({});
    expect(r.changed).toEqual([PATH]);
    expect(readFileSync(join(r.cwd, PATH), 'utf8')).toBe(TEMPLATE);
    expect((await upgrade({ [PATH]: TEMPLATE })).changed).toEqual([]);
  });

  it('a workflow of that name the app changed is left alone', async () => {
    const own = TEMPLATE.replace("cron: '23 7 * * *'", "cron: '0 3 * * *'");
    const r = await upgrade({ [PATH]: own });
    expect(r.changed).toEqual([]);
    expect(readFileSync(join(r.cwd, PATH), 'utf8')).toBe(own);
  });
});

describe('the workflow itself (P26-22, SB·6)', () => {
  it('only GITHUB_TOKEN with contents: write, no third-party action, only claude/* merged into main and over a day old', () => {
    expect(TEMPLATE).toContain('permissions:\n  contents: write\n');
    expect(TEMPLATE).not.toMatch(/^\s*-?\s*uses:/m);
    expect(TEMPLATE).toContain('GH_TOKEN: ${{ github.token }}');
    expect(TEMPLATE).not.toMatch(/secrets\./);
    expect(TEMPLATE).toContain("grep -Eq '^claude/[A-Za-z0-9._/-]+$'");
    expect(TEMPLATE).toContain('compare/main...$name');
    expect(TEMPLATE).toContain('if [ "$ahead" != "0" ]; then');
    expect(TEMPLATE).toContain('if [ "$age" -lt 86400 ]; then');
    // The one delete, behind those checks; nothing else writes.
    expect(TEMPLATE.match(/-X DELETE/g)).toHaveLength(1);
    expect(TEMPLATE).not.toMatch(/-X (POST|PUT|PATCH)/);
    expect(TEMPLATE).not.toMatch(/heads\/main\b/);
  });

  it('the name rule lets only claude/* through (main, another prefix or an odd name never)', () => {
    const rule = /^claude\/[A-Za-z0-9._/-]+$/;
    for (const ok of ['claude/p26-22-p6', 'claude/a.b_c/d']) expect(rule.test(ok), ok).toBe(true);
    for (const no of ['main', 'master', 'claude', 'claude/', 'feature/x', 'claude/x y', 'claude/x;rm', 'claude/$(x)', 'Claude/x']) expect(rule.test(no), no).toBe(false);
  });
});
