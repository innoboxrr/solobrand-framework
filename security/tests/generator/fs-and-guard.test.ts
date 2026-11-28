/**
 * T-GE-3, T-GE-4, T-GE-5, T-AC-1, T-AC-7 — the generator writing to a real disk (temp dirs), through the
 * CLI's and the dev MCP's file systems, and guard over the result. Node-only.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { generate, guard, parseSpec, type AppSpec } from '@solobrand/generator';
import { nodeFileSystem as cliFs } from '../../../packages/cli/src/index.js';
import { callTool, insideRoot, nodeFileSystem as mcpFs, resolveInside } from '../../../packages/mcp/src/index.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sb-sec-'));
  dirs.push(d);
  return d;
};

const SPEC_JSON = {
  app: 'demo',
  models: { Nota: { fields: { titulo: 'string|max:120' }, policy: { owner: 'user_id', public: ['index'] } } },
};
function spec(): AppSpec {
  const r = parseSpec(SPEC_JSON);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.value;
}
async function freshApp(): Promise<{ root: string; outside: string }> {
  const root = tmp();
  const outside = tmp();
  writeFileSync(join(root, 'app.json'), JSON.stringify(SPEC_JSON));
  await generate(spec(), cliFs(), { root });
  return { root, outside };
}

describe('generated policy surface (T-AC-1, T-AC-7)', () => {
  it('only the actions listed in policy.public are open; the rest are owner-scoped', async () => {
    const { root } = await freshApp();
    const read = (p: string) => readFileSync(join(root, p), 'utf8');
    const policy = read('app/policies/NotaPolicy.ts');
    expect(policy).toMatch(/index:\s*\(\)\s*=>\s*true|index:\s*guest\(/);
    for (const a of ['show', 'update', 'destroy']) expect(policy, a).toMatch(new RegExp(`${a}:[^\\n]*owns`));
  });

  it('the generated tests assert that another user gets 404 on show/update/destroy', async () => {
    const { root } = await freshApp();
    const tests = readFileSync(join(root, 'tests/nota.test.ts'), 'utf8');
    expect(tests).toMatch(/404/);
    expect(tests).toMatch(/another|other|someone else|anotherClient/i);
  });
});

describe('guard catches a loosened skeleton (T-GE-4)', () => {
  const ROOT_REQ = 'app/http/requests/nota/UpdateNotaRequest.ts';

  it('authorize() changed outside a hueco is flagged; code inside a hueco is not', async () => {
    const { root } = await freshApp();
    const path = join(root, ROOT_REQ);
    const original = readFileSync(path, 'utf8');
    expect(await guard(cliFs(), root)).toEqual([]);
    writeFileSync(path, original.replace(/override authorize\([^)]*\)[^{]*\{[^}]*\}/, 'override authorize(): boolean { return true; }'));
    expect((await guard(cliFs(), root)).some((f) => f.kind === 'edited_outside_hueco' && f.path === ROOT_REQ)).toBe(true);
    writeFileSync(path, original.replace(/(\/\/ @hueco update\.before\n)/, '$1    const audit = 1; void audit;\n'));
    expect(await guard(cliFs(), root)).toEqual([]);
  });

  it('AUD-42: the index owner scope is skeleton — dropping it is a guard finding, not hueco code', async () => {
    const root = tmp();
    const owned = { app: 'demo', models: { Nota: { fields: { titulo: 'string|max:120' }, soft_deletes: true, policy: { owner: 'user_id' } } } };
    writeFileSync(join(root, 'app.json'), JSON.stringify(owned));
    const parsed = parseSpec(owned);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
    await generate(parsed.value, cliFs(), { root });
    const INDEX = 'app/http/requests/nota/IndexNotaRequest.ts';
    const path = join(root, INDEX);
    const original = readFileSync(path, 'utf8');
    expect(original.indexOf(".ownedBy('user_id', user.id)")).toBeGreaterThan(0);
    expect(original.indexOf(".ownedBy('user_id', user.id)")).toBeLessThan(original.indexOf('// @hueco index.before'));
    expect(original.indexOf("whereNull('deleted_at')")).toBeGreaterThan(0);
    expect(original.indexOf("whereNull('deleted_at')")).toBeLessThan(original.indexOf('// @hueco index.before'));
    expect(await guard(cliFs(), root)).toEqual([]);
    writeFileSync(path, original.replace(".ownedBy('user_id', user.id)", ''));
    expect((await guard(cliFs(), root)).some((f) => f.kind === 'edited_outside_hueco' && f.path === INDEX)).toBe(true);
    writeFileSync(path, original.replace("query = query.whereNull('deleted_at');", ''));
    expect((await guard(cliFs(), root)).some((f) => f.kind === 'edited_outside_hueco' && f.path === INDEX)).toBe(true);
  });

  it('AUD-42: hueco code that closes the method and redefines authorize() via the prototype is a guard finding', async () => {
    const { root } = await freshApp();
    const path = join(root, ROOT_REQ);
    writeFileSync(path, readFileSync(path, 'utf8').replace(/(\/\/ @hueco update\.before\n)/, '$1  }\n  static { this.prototype.authorize = () => Promise.resolve(true); }\n  async smuggled(): Promise<void> {\n'));
    const findings = await guard(cliFs(), root);
    expect(findings.map((f) => f.messageKey)).toEqual(expect.arrayContaining(['generator.finding.hueco_unbalanced', 'generator.finding.hueco_reaches_class']));
  });

  it('editing the manifest to match the loosened file does not silence guard', async () => {
    const { root } = await freshApp();
    const path = join(root, ROOT_REQ);
    writeFileSync(path, readFileSync(path, 'utf8').replace(/override authorize\([^)]*\)[^{]*\{[^}]*\}/, 'override authorize(): boolean { return true; }'));
    const manifestPath = join(root, '.solobrand/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: Record<string, { hash: string }> };
    const { createHash } = await import('node:crypto');
    const emptied = readFileSync(path, 'utf8').replace(/(\/\/ @hueco [^\n]*\n)[\s\S]*?(\s*\/\/ @fin-hueco)/g, '$1$2');
    manifest.files[ROOT_REQ]!.hash = createHash('sha256').update(emptied).digest('hex');
    writeFileSync(manifestPath, JSON.stringify(manifest));
    expect((await guard(cliFs(), root)).length).toBeGreaterThan(0);
  });
});

describe('writes never leave the app (T-GE-3, T-GE-5)', () => {
  it('the MCP path checks refuse ../, absolute paths and NUL, and a symlink out of the app', async () => {
    const root = tmp();
    const outside = tmp();
    for (const p of ['../x', '/etc/passwd', 'a/../../x', 'a\0b']) expect(insideRoot(root, p), p).toBeNull();
    writeFileSync(join(outside, 'secret.txt'), 'precious');
    symlinkSync(outside, join(root, 'link'));
    const ctx = { cwd: root, fs: mcpFs(), knowledge: [], realpath: mcpFs().realpath };
    expect(await resolveInside(ctx, 'link/secret.txt')).toBeNull();
  });

  // SEC-019 (fixed): both file systems wrote with fs.writeFile, which follows symlinks: a repository that
  // ships `app/models/Nota.ts -> ~/.npmrc` (or a symlinked .solobrand/manifest.json) made
  // `sb generate` / the MCP `generate` tool overwrite that file outside the project. Now every
  // generator write goes through `writeInside`, which lstat's each segment and refuses a link out.
  it('SEC-019: sb generate never writes through a symlinked FILE to outside the app', async () => {
    const { root, outside } = await freshApp();
    const victim = join(outside, 'victim.txt');
    writeFileSync(victim, 'precious');
    const target = join(root, 'app/models/Nota.ts');
    rmSync(target);
    symlinkSync(victim, target);
    await generate(spec(), cliFs(), { root }).catch(() => undefined);
    expect(readFileSync(victim, 'utf8')).toBe('precious');
  });

  it('SEC-019: sb generate never writes into a symlinked DIRECTORY outside the app', async () => {
    const root = tmp();
    const outside = tmp();
    mkdirSync(join(root, 'app'), { recursive: true });
    symlinkSync(outside, join(root, 'app/models'));
    await generate(spec(), cliFs(), { root }).catch(() => undefined);
    expect(existsSync(join(outside, 'Nota.ts'))).toBe(false);
  });

  it('SEC-019: sb generate never writes into a JUNCTION (Windows) or directory link outside the app', async () => {
    const root = tmp();
    const outside = tmp();
    mkdirSync(join(root, 'app'), { recursive: true });
    symlinkSync(outside, join(root, 'app/policies'), 'junction');
    await expect(generate(spec(), cliFs(), { root })).rejects.toThrow(/outside the app/);
    expect(existsSync(join(outside, 'NotaPolicy.ts'))).toBe(false);
  });

  it('SEC-019: a symlink that stays inside the app is still written through', async () => {
    const root = tmp();
    mkdirSync(join(root, 'real-models'), { recursive: true });
    mkdirSync(join(root, 'app'), { recursive: true });
    symlinkSync(join(root, 'real-models'), join(root, 'app/models'), 'junction');
    await generate(spec(), cliFs(), { root });
    expect(existsSync(join(root, 'real-models/Nota.ts'))).toBe(true);
  });

  it('SEC-019: the MCP generate tool (write: true) never writes through a symlink', async () => {
    const { root, outside } = await freshApp();
    const victim = join(outside, 'manifest-target.txt');
    writeFileSync(victim, 'precious');
    rmSync(join(root, '.solobrand/manifest.json'));
    symlinkSync(victim, join(root, '.solobrand/manifest.json'));
    const fs = mcpFs();
    await callTool('generate', { write: true }, { cwd: root, fs, knowledge: [], realpath: fs.realpath }).catch(() => undefined);
    expect(readFileSync(victim, 'utf8')).toBe('precious');
  });
});
