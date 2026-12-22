// node --test scripts/release   (zero dependencies; runs in CI next to vitest)
import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkPackedFiles, checkRepo, findStubCalls, hasStatusSection } from './prepublish-check.mjs';
import { packOne } from './pack.mjs';
import { isPublished, publishArgs, validatePlan } from './publish.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { setInternalPeerRanges, syncGeneratorVersion, topoSort } from './lib.mjs';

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

  it('REFUSES a generator whose built GENERATOR_VERSION is not its package version (P24-66)', async () => {
    const root = await fixture([{ dir: 'generator', name: '@solobrand/generator', version: '0.1.26' }]);
    const built = join(root, 'packages/generator/dist/manifest');
    await mkdir(built, { recursive: true });
    await writeFile(join(built, 'version.js'), "export const GENERATOR_VERSION = '0.1.25';\n");
    let r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.packages[0].problems.join('\n'), /GENERATOR_VERSION 0\.1\.25.*0\.1\.26/);
    await writeFile(join(built, 'version.js'), "export const GENERATOR_VERSION = '0.1.26';\n");
    r = await checkRepo(root);
    assert.equal(r.ok, true, JSON.stringify(r));
  });

  it('REFUSES a generator build with no GENERATOR_VERSION (P24-66)', async () => {
    const root = await fixture([{ dir: 'generator', name: '@solobrand/generator' }]);
    const r = await checkRepo(root);
    assert.equal(r.ok, false);
    assert.match(r.packages[0].problems.join('\n'), /GENERATOR_VERSION \(none\)/);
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
    assert.deepEqual(publishArgs({ target: '/t/solobrand-core-0.1.0.tgz' }), ['publish', '/t/solobrand-core-0.1.0.tgz', '--provenance', '--access', 'public']);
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

describe('publish plan (the tarballs the publish job trusts)', () => {
  const ok = { name: '@solobrand/core', version: '0.1.0', dir: 'packages/core', tarball: 'solobrand-core-0.1.0.tgz' };
  it('accepts a well-formed plan', () => assert.deepEqual(validatePlan([ok]), [ok]));
  it('accepts an empty plan', () => assert.deepEqual(validatePlan([]), []));
  it('refuses a package outside @solobrand', () => assert.throws(() => validatePlan([{ ...ok, name: 'evil' }])));
  it('refuses a tarball path that escapes the plan folder', () => {
    for (const tarball of ['../x.tgz', '/tmp/x.tgz', 'sub/x.tgz', 'x.tar']) assert.throws(() => validatePlan([{ ...ok, tarball }]), /tarball/);
  });
  it('refuses a plan off lockstep', () => {
    assert.throws(() => validatePlan([ok, { ...ok, name: '@solobrand/db', version: '0.2.0', dir: 'packages/db' }]), /lockstep/);
  });
});

describe('release.yml (SEC-010: least privilege, nothing mutable, explicit yes to publish)', () => {
  const yml = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
  /** Text of one job, from its key to the next top-level job key. */
  const job = (name) => {
    const m = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z-]+:\\n|(?![\\s\\S]))`, 'm').exec(yml);
    assert.ok(m, `job ${name} exists`);
    return m[1];
  };

  it('pins every action to a full commit SHA', () => {
    const uses = [...yml.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
    assert.ok(uses.length >= 5);
    for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, u);
  });

  it('no job restores or saves an Actions cache (P24-254: cache poisoning)', () => {
    const lines = yml.split('\n').filter((l) => !l.trimStart().startsWith('#'));
    assert.deepEqual(lines.filter((l) => /^\s*cache(-dependency-path)?\s*:/.test(l) || /actions\/cache@/.test(l)), []);
  });

  it('every npm ci skips install scripts and no checkout persists credentials', () => {
    assert.doesNotMatch(yml, /npm (ci|install)(?! --ignore-scripts)/);
    const checkouts = yml.match(/actions\/checkout@/g).length;
    assert.equal(yml.match(/persist-credentials: false/g).length, checkouts);
  });

  it('the publishing job (OIDC) installs and builds nothing', () => {
    const p = job('publish');
    assert.match(p, /id-token: write/);
    assert.doesNotMatch(p, /npm (ci|install)|npm run|changesets\/action/);
    assert.match(p, /--plan/);
  });

  it('only the publish job mints an OIDC token; no job uses an npm token (P24-70)', () => {
    assert.doesNotMatch(job('pack'), /NPM_TOKEN|id-token|NODE_AUTH_TOKEN/);
    assert.doesNotMatch(job('pack'), /contents: write|pull-requests: write/);
  });

  it('publishing needs a manual dispatch from main typing "publish", or a v* tag on main', () => {
    const p = job('pack');
    assert.match(p, /github\.event_name == 'workflow_dispatch' && inputs\.confirm == 'publish' && github\.ref == 'refs\/heads\/main'/);
    assert.match(p, /startsWith\(github\.ref, 'refs\/tags\/v'\)/);
    assert.match(p, /merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/);
    assert.match(job('publish'), /needs: pack/);
  });

  it('no job opens a pull request or pushes a branch; a push to main runs nothing', () => {
    const jobs = [...yml.slice(yml.indexOf('\njobs:\n')).matchAll(/^  ([a-z-]+):\n/gm)].map((m) => m[1]);
    assert.deepEqual(jobs, ['pack', 'publish']);
    assert.doesNotMatch(yml, /pull-requests:|changesets\/action|version-pr/);
    const on = yml.slice(yml.indexOf('\non:\n'), yml.indexOf('\nconcurrency:'));
    assert.doesNotMatch(on, /branches:/);
    assert.match(on, /tags: \['v\*'\]/);
  });

  it('without NPM_TRUSTED_PUBLISHING the publish job skips with a notice instead of failing; no token anywhere', () => {
    const p = job('publish');
    assert.match(p, /vars.NPM_TRUSTED_PUBLISHING/);
    assert.doesNotMatch(yml, /NPM_TOKEN|NODE_AUTH_TOKEN|registry-url/);
    assert.match(p, /::notice title=npm publish skipped::/);
    for (const step of p.split(/\n      - /).slice(2)) assert.match(step, /if: steps\.npm\.outputs\.ready == 'true'/);
  });
});

describe('the tarball holds what "files" promises (sb new needs the cli template)', () => {
  it('accepts a tarball with every entry', () => {
    const m = { files: ['dist', 'templates', 'README.md'] };
    assert.deepEqual(checkPackedFiles(m, ['package.json', 'dist/bin.js', 'templates/app/app.json', 'README.md']), []);
  });

  it('REFUSES a tarball missing a promised folder (@solobrand/cli 0.1.0-0.1.2)', () => {
    const problems = checkPackedFiles({ files: ['dist', 'templates', 'README.md'] }, ['package.json', 'dist/bin.js', 'README.md']);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /"templates"/);
  });

  it('does not mistake a prefix for the folder, and skips globs', () => {
    assert.equal(checkPackedFiles({ files: ['templates'] }, ['templates-old/x']).length, 1);
    assert.deepEqual(checkPackedFiles({ files: ['dist/**/*.js'] }, []), []);
  });

  it('runs the package OWN prepack around npm pack --ignore-scripts, and cleans up', async () => {
    const root = await mkdtemp(join(tmpdir(), 'sb-pack-'));
    tmp.push(root);
    const dir = join(root, 'cli');
    const out = join(root, 'out');
    await mkdir(join(dir, 'dist'), { recursive: true });
    await mkdir(out, { recursive: true });
    await writeFile(join(dir, 'dist', 'bin.js'), 'console.log(1);\n');
    await writeFile(join(dir, 'copy.mjs'), [
      "import { mkdirSync, rmSync, writeFileSync } from 'node:fs';",
      "if (process.argv[2] === '--clean') rmSync('templates', { recursive: true, force: true });",
      "else { mkdirSync('templates/app', { recursive: true }); writeFileSync('templates/app/app.json', '{}'); }",
      '',
    ].join('\n'));
    const manifest = {
      name: '@solobrand/cli-fixture', version: '0.0.0', license: 'MIT', files: ['dist', 'templates'],
      scripts: { prepack: 'node copy.mjs', postpack: 'node copy.mjs --clean' },
    };
    await writeFile(join(dir, 'package.json'), JSON.stringify(manifest));

    const info = packOne({ name: manifest.name, dir, manifest }, out);
    assert.ok(info.files.some((f) => f.path === 'templates/app/app.json'), 'the template travels in the tarball');
    assert.equal(existsSync(join(dir, 'templates')), false, 'postpack removed the copy');

    // Without the prepack (what the release did until now) the gate refuses the tarball.
    const bare = { ...manifest, scripts: {} };
    await writeFile(join(dir, 'package.json'), JSON.stringify(bare));
    assert.throws(() => packOne({ name: bare.name, dir, manifest: bare }, out), /nothing under "templates"/);
  });

  it('the real @solobrand/cli promises its template and copies it in prepack', () => {
    const cli = JSON.parse(readFileSync(new URL('../../packages/cli/package.json', import.meta.url), 'utf8'));
    assert.ok(cli.files.includes('templates'));
    assert.match(cli.scripts.prepack, /copy-template/);
  });
});

describe('syncGeneratorVersion (P24-66)', () => {
  const made = [];
  after(async () => {
    for (const d of made) await rm(d, { recursive: true, force: true });
  });
  async function fixture(version, constant) {
    const root = await mkdtemp(join(tmpdir(), 'sb-genver-'));
    made.push(root);
    await mkdir(join(root, 'packages/generator/src/manifest'), { recursive: true });
    await writeFile(join(root, 'packages/generator/package.json'), JSON.stringify({ name: '@solobrand/generator', version }));
    await writeFile(join(root, 'packages/generator/src/manifest/version.ts'), `/** doc */\nexport const GENERATOR_VERSION = '${constant}';\n`);
    return root;
  }
  it('rewrites the constant to the bumped package version', async () => {
    const root = await fixture('0.2.0', '0.1.3');
    assert.equal(await syncGeneratorVersion(root), '0.2.0');
    assert.equal(readFileSync(join(root, 'packages/generator/src/manifest/version.ts'), 'utf8'), "/** doc */\nexport const GENERATOR_VERSION = '0.2.0';\n");
  });
  it('leaves an up-to-date file alone and refuses a file without the constant', async () => {
    const root = await fixture('0.1.3', '0.1.3');
    assert.equal(await syncGeneratorVersion(root), '0.1.3');
    await writeFile(join(root, 'packages/generator/src/manifest/version.ts'), 'export const OTHER = 1;\n');
    await assert.rejects(() => syncGeneratorVersion(root), /no GENERATOR_VERSION/);
  });
  it('the real repo: the constant equals the generator package version', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../../packages/generator/package.json', import.meta.url), 'utf8'));
    const src = readFileSync(new URL('../../packages/generator/src/manifest/version.ts', import.meta.url), 'utf8');
    assert.ok(src.includes(`GENERATOR_VERSION = '${pkg.version}'`));
  });
});

describe('commit authorship (scripts/ci/commit-authorship.sh, owner rule)', () => {
  const SCRIPT = join(process.cwd(), 'scripts/ci/commit-authorship.sh');
  async function repo(commits) {
    const dir = await mkdtemp(join(tmpdir(), 'sb-authorship-'));
    tmp.push(dir);
    const git = (args, env = {}) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env } });
    git(['init', '-q', '-b', 'main']);
    for (const [i, c] of commits.entries()) {
      await writeFile(join(dir, `f${i}.txt`), String(i));
      git(['add', '.']);
      const who = c.author ?? 'Homero Raul <12868727+hrauvc@users.noreply.github.com>';
      const [, name, email] = /^(.*) <(.*)>$/.exec(who);
      git(['commit', '-q', '-m', c.message ?? `commit ${i}`], { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email });
    }
    return spawnSync('bash', [SCRIPT], { cwd: dir, encoding: 'utf8' });
  }
  it('passes a clean history', async () => {
    assert.equal((await repo([{}, { message: 'fix: something' }])).status, 0);
  });
  it('fails an AI author, an AI co-author trailer, and a «Generated with Claude Code» message — any hash but the excepted one', async () => {
    for (const bad of [{ author: 'Claude <noreply@anthropic.com>' }, { message: 'x\n\nCo-Authored-By: Claude <noreply@anthropic.com>' }, { message: 'x\n\nGenerated with [Claude Code](https://claude.ai/code)' }]) {
      const r = await repo([{}, bad]);
      assert.equal(r.status, 1, JSON.stringify(bad));
      assert.match(r.stdout, /Commit authorship/);
    }
  });
  it('the exception is one exact hash, kept in the script', () => {
    const text = readFileSync(SCRIPT, 'utf8');
    assert.equal((text.match(/^ALLOWED=/gm) ?? []).length, 1);
    assert.match(text, /^ALLOWED='\^c64916fbdf2843849bf8b32e982d5de2fc61968e '$/m);
  });
});


describe('every workflow (P24-254: zizmor artipacked, template-injection)', () => {
  const dir = new URL('../../.github/workflows/', import.meta.url);
  const files = ['ci.yml', 'docs.yml', 'release.yml'];
  it('every checkout drops its credentials', () => {
    for (const f of files) {
      const yml = readFileSync(new URL(f, dir), 'utf8');
      assert.equal((yml.match(/persist-credentials: false/g) ?? []).length, (yml.match(/actions\/checkout@/g) ?? []).length, f);
    }
  });
  it('no run: script splices a matrix value in (it goes through env:)', () => {
    for (const f of files) {
      const yml = readFileSync(new URL(f, dir), 'utf8');
      const runs = [...yml.matchAll(/^\s*run:\s*(.*)$/gm)].map((m) => m[1]);
      assert.deepEqual(runs.filter((r) => /\$\{\{\s*matrix\./.test(r)), [], f);
    }
  });
});

describe('setInternalPeerRanges (a minor must not make the 0.x group 1.0.0)', () => {
  it('opens internal peers to >=current <1, then pins them to ^new; other peers untouched', async () => {
    const root = await fixture([
      { dir: 'auth', name: '@solobrand/auth', version: '0.1.71' },
      {
        dir: 'platform',
        name: '@solobrand/platform',
        version: '0.1.71',
        manifest: { peerDependencies: { '@solobrand/auth': '0.1.71', hono: '^4.0.0' } },
      },
    ]);
    const file = join(root, 'packages/platform/package.json');
    const peers = () => JSON.parse(readFileSync(file, 'utf8')).peerDependencies;

    assert.deepEqual(await setInternalPeerRanges(root, 'open'), ['@solobrand/platform: @solobrand/auth >=0.1.71 <1']);
    assert.deepEqual(peers(), { '@solobrand/auth': '>=0.1.71 <1', hono: '^4.0.0' });

    // What `changeset version` does to the versions, then the pin.
    const m = JSON.parse(readFileSync(file, 'utf8'));
    await writeFile(file, JSON.stringify({ ...m, version: '0.2.0' }));
    await setInternalPeerRanges(root, 'pin');
    assert.deepEqual(peers(), { '@solobrand/auth': '^0.2.0', hono: '^4.0.0' });
    // Idempotent.
    assert.deepEqual(await setInternalPeerRanges(root, 'pin'), []);
  });

  it('from 1.0 on, open leaves the ranges alone', async () => {
    const root = await fixture([
      { dir: 'auth', name: '@solobrand/auth', version: '1.0.0' },
      { dir: 'platform', name: '@solobrand/platform', version: '1.0.0', manifest: { peerDependencies: { '@solobrand/auth': '^1.0.0' } } },
    ]);
    assert.deepEqual(await setInternalPeerRanges(root, 'open'), []);
  });
});
