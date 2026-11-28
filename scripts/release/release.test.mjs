// node --test scripts/release   (zero dependencies; runs in CI next to vitest)
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkRepo, findStubCalls, hasStatusSection } from './prepublish-check.mjs';
import { isPublished, publishArgs } from './publish.mjs';
import { topoSort } from './lib.mjs';

const tmp = [];
after(async () => {
  for (const d of tmp) await rm(d, { recursive: true, force: true });
});

const README_OK = '# @solobrand/x\n\nThing.\n\n## Status\n\n- implemented: all\n';

async function fixture(pkgs) {
  const root = await mkdtemp(join(tmpdir(), 'sb-release-'));
  tmp.push(root);
  for (const p of pkgs) {
    const dir = join(root, 'packages', p.dir);
    await mkdir(join(dir, 'dist'), { recursive: true });
    const manifest = {
      name: p.name,
      version: p.version ?? '0.1.0',
      license: 'MIT',
      main: './dist/index.js',
      types: './dist/index.d.ts',
      files: ['dist', 'README.md'],
      repository: { type: 'git', url: 'https://github.com/innoboxrr/solobrand-framework.git' },
      ...(p.manifest ?? {}),
    };
    await writeFile(join(dir, 'package.json'), JSON.stringify(manifest));
    if (p.readme !== null) await writeFile(join(dir, 'README.md'), p.readme ?? README_OK);
    if (p.dist !== null) {
      await writeFile(join(dir, 'dist', 'index.js'), p.dist ?? 'export const x = 1;\n');
      await writeFile(join(dir, 'dist', 'index.d.ts'), 'export declare const x = 1;\n');
    }
  }
  return root;
}

describe('findStubCalls', () => {
  it('finds a call to the stub', () => {
    assert.deepEqual(findStubCalls("a\nexport function f() { return notImplemented('F3'); }\n"), [2]);
  });
  it('finds a spaced call', () => {
    assert.deepEqual(findStubCalls("notImplemented ('F1')"), [1]);
  });
  it('allows the definition that core ships', () => {
    assert.deepEqual(findStubCalls('export function notImplemented(front) {\n  throw new Error(front);\n}'), []);
  });
  it('allows a re-export without a call', () => {
    assert.deepEqual(findStubCalls("export { notImplemented } from './errors.js';"), []);
  });
});

describe('hasStatusSection', () => {
  it('accepts ## Status with content', () => assert.equal(hasStatusSection(README_OK), true));
  it('accepts ### Status', () => assert.equal(hasStatusSection('# x\n### Status\nDone.\n'), true));
  it('rejects a missing section', () => assert.equal(hasStatusSection('# x\n\n## Usage\nfoo\n'), false));
  it('rejects an empty section', () => assert.equal(hasStatusSection('# x\n\n## Status\n\n## Usage\nfoo\n'), false));
  it('rejects the word Status in prose', () => assert.equal(hasStatusSection('# x\nStatus: under construction\n'), false));
});

describe('checkRepo (the publish gate)', () => {
  it('passes a finished package', async () => {
    const root = await fixture([{ dir: 'core', name: '@solobrand/core' }]);
    const r = await checkRepo(root);
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  it('REFUSES a dist that still calls notImplemented(', async () => {
    const root = await fixture([{ dir: 'auth', name: '@solobrand/auth', dist: "export const login = () => notImplemented('F3');\n" }]);
    const r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.packages[0].problems.join('\n'), /notImplemented\(/);
  });

  it('REFUSES a README without a Status section', async () => {
    const root = await fixture([{ dir: 'db', name: '@solobrand/db', readme: '# @solobrand/db\n\n## Usage\nx\n' }]);
    const r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.packages[0].problems.join('\n'), /Status/);
  });

  it('REFUSES a missing README', async () => {
    const root = await fixture([{ dir: 'db', name: '@solobrand/db', readme: null }]);
    assert.equal((await checkRepo(root)).ok, false);
  });

  it('REFUSES an unbuilt package (no dist)', async () => {
    const root = await fixture([{ dir: 'db', name: '@solobrand/db', dist: null }]);
    const r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.packages[0].problems.join('\n'), /dist\/ is missing/);
  });

  it('REFUSES packages that are not in lockstep', async () => {
    const root = await fixture([
      { dir: 'core', name: '@solobrand/core', version: '0.2.0' },
      { dir: 'db', name: '@solobrand/db', version: '0.1.0' },
    ]);
    const r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.problems.join('\n'), /lockstep/);
  });

  it('REFUSES an internal dependency off the lockstep version', async () => {
    const root = await fixture([
      { dir: 'core', name: '@solobrand/core' },
      { dir: 'db', name: '@solobrand/db', manifest: { dependencies: { '@solobrand/core': '0.0.0' } } },
    ]);
    const r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.packages.find((p) => p.name === '@solobrand/db').problems.join('\n'), /lockstep version 0\.1\.0/);
  });

  it('REFUSES a manifest without repository (provenance needs it)', async () => {
    const root = await fixture([{ dir: 'core', name: '@solobrand/core', manifest: { repository: undefined } }]);
    assert.equal((await checkRepo(root)).ok, false);
  });

  it('REFUSES a main that the build did not produce', async () => {
    const root = await fixture([{ dir: 'core', name: '@solobrand/core', manifest: { main: './dist/missing.js' } }]);
    assert.equal((await checkRepo(root)).ok, false);
  });

  it('ignores private packages', async () => {
    const root = await fixture([
      { dir: 'core', name: '@solobrand/core' },
      { dir: 'scratch', name: '@solobrand/scratch', manifest: { private: true }, readme: null, dist: null },
    ]);
    assert.equal((await checkRepo(root)).ok, true);
  });

  it('--only limits the per-package checks', async () => {
    const root = await fixture([
      { dir: 'core', name: '@solobrand/core' },
      { dir: 'auth', name: '@solobrand/auth', dist: "notImplemented('F3')" },
    ]);
    assert.equal((await checkRepo(root, ['@solobrand/core'])).ok, true);
    assert.equal((await checkRepo(root, ['@solobrand/auth'])).ok, false);
  });
});

describe('publish', () => {
  it('publishes with provenance and public access by default', () => {
    assert.deepEqual(publishArgs(), ['publish', '--provenance', '--access', 'public']);
    assert.deepEqual(publishArgs({ dryRun: true, provenance: false }), ['publish', '--access', 'public', '--dry-run']);
  });

  it('treats E404 as not yet published and other failures as errors', () => {
    const fake = (status, stdout, stderr) => () => ({ status, stdout, stderr });
    assert.equal(isPublished('@solobrand/core', '0.1.0', fake(0, '"0.1.0"\n', '')), true);
    assert.equal(isPublished('@solobrand/core', '0.1.0', fake(1, '', 'npm error code E404')), false);
    assert.throws(() => isPublished('@solobrand/core', '0.1.0', fake(1, '', 'npm error code ECONNRESET')));
  });

  it('orders packages after their workspace dependencies', () => {
    const p = (name, deps = {}) => ({ name, manifest: { dependencies: deps } });
    const order = topoSort([
      p('@solobrand/auth', { '@solobrand/db': '0.1.0', '@solobrand/core': '0.1.0' }),
      p('@solobrand/db', { '@solobrand/core': '0.1.0' }),
      p('@solobrand/core', { zod: '^3' }),
    ]).map((x) => x.name);
    assert.deepEqual(order, ['@solobrand/core', '@solobrand/db', '@solobrand/auth']);
  });

  it('detects a dependency cycle', () => {
    const p = (name, deps) => ({ name, manifest: { dependencies: deps } });
    assert.throws(() => topoSort([p('a', { b: '1' }), p('b', { a: '1' })]), /cycle/);
  });
});
