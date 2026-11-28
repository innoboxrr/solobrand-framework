// node --test codemods/*.test.mjs
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { compareVersions, installedPackages, planCodemods, runCodemods } from './runner.mjs';

const tmp = [];
after(async () => {
  for (const d of tmp) await rm(d, { recursive: true, force: true });
});

const RENAME = `export const description = 'Rename gate() to policy()';
export default async function (api) {
  for (const f of await api.files(/\\.ts$/)) {
    const src = await api.read(f);
    const next = src.replaceAll('gate(', 'policy(');
    if (next !== src) await api.write(f, next);
  }
}
`;

/** An app with @solobrand/auth installed declaring codemods. */
async function app({ codemods = { '0.3.0': './codemods/0.3.0.mjs' }, body = RENAME, files = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'sb-codemod-'));
  tmp.push(root);
  const pkg = join(root, 'node_modules', '@solobrand', 'auth');
  await mkdir(join(pkg, 'codemods'), { recursive: true });
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@solobrand/auth', version: '0.3.0', solobrand: { codemods } }));
  await writeFile(join(pkg, 'codemods', '0.3.0.mjs'), body);
  await mkdir(join(root, 'src'), { recursive: true });
  for (const [rel, text] of Object.entries({ 'src/app.ts': 'gate(user);\n', ...files })) {
    await mkdir(join(root, rel, '..'), { recursive: true });
    await writeFile(join(root, rel), text);
  }
  return root;
}

const quiet = () => {};

describe('compareVersions', () => {
  it('orders by semver precedence', () => {
    const sorted = ['1.0.0', '0.10.0', '0.2.0', '1.0.0-beta.2', '1.0.0-beta.10', '1.0.0-alpha', '0.2.1'].sort(compareVersions);
    assert.deepEqual(sorted, ['0.2.0', '0.2.1', '0.10.0', '1.0.0-alpha', '1.0.0-beta.2', '1.0.0-beta.10', '1.0.0']);
  });
  it('rejects garbage', () => assert.throws(() => compareVersions('latest', '1.0.0')));
});

describe('planCodemods', () => {
  const pkgs = [
    { name: '@solobrand/db', dir: '/x/db', codemods: { '0.2.0': './a.mjs', '0.4.0': './b.mjs' } },
    { name: '@solobrand/auth', dir: '/x/auth', codemods: { '0.2.0': './c.mjs', '0.3.0': './d.mjs' } },
  ];
  it('selects (from, to] in version order, then package name', () => {
    const plan = planCodemods(pkgs, '0.1.0', '0.3.0').map((s) => `${s.package}@${s.version}`);
    assert.deepEqual(plan, ['@solobrand/auth@0.2.0', '@solobrand/db@0.2.0', '@solobrand/auth@0.3.0']);
  });
  it('excludes the version you are already on', () => {
    assert.deepEqual(planCodemods(pkgs, '0.2.0', '0.3.0').map((s) => s.version), ['0.3.0']);
  });
  it('refuses a downgrade', () => assert.throws(() => planCodemods(pkgs, '0.4.0', '0.1.0'), /downgrade/));
  it('refuses a codemod path that escapes the package', () => {
    assert.throws(() => planCodemods([{ name: 'p', dir: '/x', codemods: { '1.0.0': '../../evil.mjs' } }], '0.1.0', '1.0.0'), /relative/);
    assert.throws(() => planCodemods([{ name: 'p', dir: '/x', codemods: { '1.0.0': '/etc/evil.mjs' } }], '0.1.0', '1.0.0'), /relative/);
  });
});

describe('runCodemods', () => {
  it('finds installed packages and their codemods', async () => {
    const root = await app();
    const pkgs = await installedPackages(root);
    assert.equal(pkgs.length, 1);
    assert.deepEqual(pkgs[0].codemods, { '0.3.0': './codemods/0.3.0.mjs' });
  });

  it('applies a codemod and records it', async () => {
    const root = await app();
    const r = await runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet });
    assert.deepEqual(r.changed, ['src/app.ts']);
    assert.equal(await readFile(join(root, 'src/app.ts'), 'utf8'), 'policy(user);\n');
    const ledger = JSON.parse(await readFile(join(root, '.solobrand/codemods.json'), 'utf8'));
    assert.equal(ledger.applied.length, 1);
  });

  it('never applies the same codemod twice', async () => {
    const root = await app();
    await runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet });
    await writeFile(join(root, 'src/app.ts'), 'gate(again);\n');
    const r = await runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet });
    assert.equal(r.ran.length, 0);
    assert.equal(r.skipped.length, 1);
    assert.equal(await readFile(join(root, 'src/app.ts'), 'utf8'), 'gate(again);\n');
  });

  it('dry run writes nothing, not even the ledger', async () => {
    const root = await app();
    const r = await runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', dryRun: true, log: quiet });
    assert.deepEqual(r.changed, ['src/app.ts']);
    assert.equal(await readFile(join(root, 'src/app.ts'), 'utf8'), 'gate(user);\n');
    await assert.rejects(readFile(join(root, '.solobrand/codemods.json'), 'utf8'));
  });

  it('skips codemods outside the upgrade range', async () => {
    const root = await app();
    const r = await runCodemods({ cwd: root, from: '0.3.0', to: '0.3.0', log: quiet });
    assert.equal(r.ran.length, 0);
  });

  it('never lists node_modules or dist to a codemod', async () => {
    const root = await app({ files: { 'dist/out.ts': 'gate(x);\n' } });
    await runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet });
    assert.equal(await readFile(join(root, 'dist/out.ts'), 'utf8'), 'gate(x);\n');
  });

  it('a codemod that throws leaves the app untouched and unrecorded', async () => {
    const body = `export default async function (api) { await api.write('src/app.ts', 'broken'); throw new Error('boom'); }`;
    const root = await app({ body });
    await assert.rejects(runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet }), /boom/);
    assert.equal(await readFile(join(root, 'src/app.ts'), 'utf8'), 'gate(user);\n');
    await assert.rejects(readFile(join(root, '.solobrand/codemods.json'), 'utf8'));
  });

  it('refuses a write outside the app', async () => {
    const body = `export default async function (api) { await api.write('../escaped.txt', 'x'); }`;
    const root = await app({ body });
    await assert.rejects(runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet }), /outside the app/);
  });

  it('refuses a read outside the app', async () => {
    const body = `export default async function (api) { await api.read('../../etc/passwd'); }`;
    const root = await app({ body });
    await assert.rejects(runCodemods({ cwd: root, from: '0.2.0', to: '0.3.0', log: quiet }), /outside the app/);
  });
});
