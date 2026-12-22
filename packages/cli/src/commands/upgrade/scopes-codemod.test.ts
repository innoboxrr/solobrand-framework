/** The 0.2.14 codemod of @solobrand/cli: the actions an assistant could use declare their default scope. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const TEMPLATE = readFileSync(join(CLI, '../../templates/app/app.json'), 'utf8').replace('{{app_name}}', 'demo').replace('{{framework_version}}', '0.2.13');
const DOORS = readFileSync(join(CLI, '../../templates/app/app/routes/solobrand.ts'), 'utf8');
const NOTES = '"models": {\n    "Note": { "fields": { "title": "string" }, "policy": { "owner": "user_id" } },\n    "Payment": { "fields": { "total": "integer" }, "policy": { "owner": "user_id" } }\n  }';
const APP = TEMPLATE.replace('"models": {}', NOTES);
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.14', module: './codemods/0.2.14-scopes.mjs', dir: CLI };

async function upgrade(files: Record<string, string>): Promise<{ text: string; changed: readonly string[]; logs: string }> {
  const cwd = tempDir('sb-scopes-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.2.13', to: '0.2.14', log: (m) => logs.push(m) });
  return { text: readFileSync(join(cwd, 'app.json'), 'utf8'), changed: r.changed, logs: logs.join('\n') };
}

describe('codemod 0.2.14: default scopes', () => {
  it('writes them, lists the sensitive ones, and twice changes nothing', async () => {
    const r = await upgrade({ 'app.json': APP, 'app/routes/solobrand.ts': DOORS });
    expect(r.changed).toEqual(['app.json']);
    expect(r.text).toBe(
      APP.replace('"api_tokens": false', '"api_tokens": { "scopes": ["notes:read", "notes:write"] }').replace(
        '"title": "string" }, "policy": { "owner": "user_id" }',
        '"title": "string" }, "policy": { "owner": "user_id", "scopes": { "index": "notes:read", "show": "notes:read", "store": "notes:write", "update": "notes:write", "destroy": "notes:write" } }',
      ),
    );
    expect(r.logs).toContain('API tokens are now ON (auth.api_tokens), and 5 action(s) got a default scope');
    expect(r.logs).toContain('payments.list_payments: no scope written (money)');
    expect((await upgrade({ 'app.json': r.text, 'app/routes/solobrand.ts': DOORS })).changed).toEqual([]);
  });

  it("the app's copy of the template's door test becomes the one of now; one the app changed is told and left", async () => {
    const old = readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/solobrand-test-0.2.13.ts.txt'), 'utf8');
    const now = readFileSync(join(CLI, '../../templates/app/tests/solobrand.test.ts'), 'utf8');
    const run = async (test: string) => {
      const cwd = tempDir('sb-scopes-');
      writeFiles(cwd, { 'app.json': TEMPLATE, 'app/routes/solobrand.ts': DOORS, 'tests/solobrand.test.ts': test });
      const logs: string[] = [];
      await runCodemods({ cwd, steps: [STEP], from: () => '0.2.13', to: '0.2.14', log: (m) => logs.push(m) });
      return { text: readFileSync(join(cwd, 'tests/solobrand.test.ts'), 'utf8'), logs: logs.join('\n') };
    };
    expect((await run(old)).text).toBe(now);
    expect(await run(now)).toMatchObject({ text: now, logs: expect.not.stringContaining('not the shape') as unknown });
    const mine = old.replace('daily: 100', 'daily: 50').replace('expect(await mcp()).toBe(401);', 'expect(await mcp()).toBe(401 );');
    expect(await run(mine)).toMatchObject({ text: mine, logs: expect.stringContaining('not the shape') as unknown });
  });

  it('leaves alone an app that already declared its scopes, one with no MCP, one with no model and a broken one', async () => {
    const decided = APP.replace('"api_tokens": false', '"api_tokens": { "scopes": [] }');
    for (const files of [{ 'app.json': decided, 'app/routes/solobrand.ts': DOORS }, { 'app.json': APP }, { 'app.json': APP, 'app/routes/solobrand.ts': 'export {};\n' }, { 'app.json': TEMPLATE, 'app/routes/solobrand.ts': DOORS }, { 'app.json': '{ nope', 'app/routes/solobrand.ts': DOORS }]) {
      const r = await upgrade(files as unknown as Record<string, string>);
      expect(r.changed).toEqual([]);
      expect(r.text).toBe(files['app.json']);
      expect(r.logs).not.toBe('');
    }
  });
});
