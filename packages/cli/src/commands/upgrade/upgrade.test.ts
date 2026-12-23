import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeRunner, makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { bumpAppJsonFramework, codemodsOf, makeOutdatedCommand, makeUpgradeCommand } from './index.js';
import { fetchPackage, registryBase, type FetchLike } from './registry.js';

const spec = readFileSync(join(import.meta.dirname, '../../../../../golden/bookings.app.json'), 'utf8');

/** A registry where every package has the given versions and latest. */
function registry(versions: readonly string[], latest: string | null = versions[versions.length - 1] ?? null, fail: readonly string[] = []): FetchLike & { urls: string[] } {
  const urls: string[] = [];
  const f: FetchLike = (url) => {
    urls.push(url);
    const failing = fail.some((n) => url.endsWith(n.replace('/', '%2f')));
    return Promise.resolve({
      ok: !failing,
      status: failing ? 404 : 200,
      json: () => Promise.resolve({ 'dist-tags': latest === null ? {} : { latest }, versions: Object.fromEntries(versions.map((v) => [v, {}])) }),
    });
  };
  return Object.assign(f, { urls });
}

function app(installed: Readonly<Record<string, string>>, extra: Readonly<Record<string, string>> = {}): string {
  const cwd = tempDir();
  const deps: Record<string, string> = {};
  const files: Record<string, string> = { ...extra };
  for (const [name, v] of Object.entries(installed)) {
    deps[name] = v;
    files[`node_modules/${name}/package.json`] = JSON.stringify({ version: v });
  }
  files['package.json'] = JSON.stringify({ dependencies: { ...deps, react: '^18' }, devDependencies: { '@solobrand/cli': installed['@solobrand/core'] ?? '0.1.0' } });
  files['node_modules/@solobrand/cli/package.json'] = JSON.stringify({ version: installed['@solobrand/core'] ?? '0.1.0' });
  writeFiles(cwd, files);
  return cwd;
}

const env = { npm_config_registry: 'https://registry.example.test/' };

describe('sb outdated', () => {
  it('lists installed vs latest; exit 0, or 1 with --strict when something is behind', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0', '@solobrand/db': '0.1.0' });
    const fetch = registry(['0.1.0', '0.2.0']);
    const ctx = makeCtx(cwd);
    expect(await makeOutdatedCommand({ fetch, env }).run(ctx)).toBe(0);
    expect(ctx.text()).toMatch(/@solobrand\/core\s+0\.1\.0\s+0\.2\.0/);
    expect(fetch.urls).toContain('https://registry.example.test/@solobrand%2fcore');
    expect((ctx.out.collected['packages'] as { outdated: boolean }[]).every((p) => p.outdated)).toBe(true);
    expect(await makeOutdatedCommand({ fetch, env }).run(makeCtx(cwd, [], { strict: true }))).toBe(1);
  });

  it('up to date, no packages, no package.json, registry failing', async () => {
    const cwd = app({ '@solobrand/core': '0.2.0' });
    expect(await makeOutdatedCommand({ fetch: registry(['0.2.0']), env }).run(makeCtx(cwd, [], { strict: true }))).toBe(0);
    const bare = tempDir();
    writeFiles(bare, { 'package.json': '{}' });
    expect(await makeOutdatedCommand({ fetch: registry([]), env }).run(makeCtx(bare))).toBe(0);
    expect(await makeOutdatedCommand({ fetch: registry([]), env }).run(makeCtx(tempDir()))).toBe(1);
    const ctx = makeCtx(cwd, [], { strict: true });
    expect(await makeOutdatedCommand({ fetch: registry(['0.2.0'], '0.2.0', ['@solobrand/core']), env }).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('HTTP 404');
  });

  it('security: the registry must be https (http only for localhost)', async () => {
    expect(registryBase({ npm_config_registry: 'http://evil.example/' })).toBeNull();
    expect(registryBase({ npm_config_registry: 'not a url' })).toBeNull();
    expect(registryBase({ npm_config_registry: 'http://localhost:4873' })).toBe('http://localhost:4873/');
    expect(registryBase({})).toBe('https://registry.npmjs.org/');
    const cwd = app({ '@solobrand/core': '0.1.0' });
    const fetch = registry(['0.2.0']);
    const ctx = makeCtx(cwd);
    expect(await makeOutdatedCommand({ fetch, env: { npm_config_registry: 'http://evil.example/' } }).run(ctx)).toBe(0);
    expect(fetch.urls).toEqual([]);
  });

  it('fetchPackage rejects a non-object answer', async () => {
    const bad: FetchLike = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) });
    await expect(fetchPackage(bad, 'https://r/', '@solobrand/core')).rejects.toThrow();
    const odd: FetchLike = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) });
    expect(await fetchPackage(odd, 'https://r/', '@solobrand/core')).toEqual({ latest: null, versions: [] });
  });
});

describe('sb upgrade', () => {
  it('moves every @solobrand/* to one version, runs the codemods in (from, to] in order, then regenerates', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0', '@solobrand/db': '0.1.0' }, { 'app.json': spec });
    const log = join(cwd, 'codemods.log');
    const mod = (v: string) => `import { appendFileSync } from 'node:fs'; export default ({ from, to, version }) => appendFileSync(${JSON.stringify(log)}, \`${v}:\${from}->\${to}:\${version}\\n\`);`;
    const runner = fakeRunner((call) => {
      // npm install writes the new versions with their codemods
      if (call.args.includes('@solobrand/core@0.3.0')) {
        writeFiles(cwd, {
          'node_modules/@solobrand/core/package.json': JSON.stringify({
            version: '0.3.0',
            solobrand: { codemods: [{ version: '0.3.0', module: './c3.mjs' }, { version: '0.2.0', module: './c2.mjs' }, { version: '0.1.0', module: './old.mjs' }, { version: '0.4.0', module: './future.mjs' }] },
          }),
          'node_modules/@solobrand/core/c2.mjs': mod('core2'),
          'node_modules/@solobrand/core/c3.mjs': mod('core3'),
          'node_modules/@solobrand/db/package.json': JSON.stringify({ version: '0.3.0', solobrand: { codemods: { '0.2.5': './d.mjs' } } }),
          'node_modules/@solobrand/db/d.mjs': mod('db'),
        });
      }
      return {};
    });
    const ctx = makeCtx(cwd);
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0', '0.3.0']), env }).run(ctx)).toBe(0);
    expect(runner.calls.map((c) => c.args)).toEqual([
      ['install', '@solobrand/core@0.3.0', '@solobrand/db@0.3.0', '--save-exact'],
      ['install', '@solobrand/cli@0.3.0', '--save-dev', '--save-exact'],
    ]);
    expect(readFileSync(log, 'utf8')).toBe('core2:0.1.0->0.3.0:0.2.0\ndb:0.1.0->0.3.0:0.2.5\ncore3:0.1.0->0.3.0:0.3.0\n');
    expect(ctx.out.collected['codemods']).toEqual(['@solobrand/core@0.2.0', '@solobrand/db@0.2.5', '@solobrand/core@0.3.0']);
    expect(existsSync(join(cwd, '.solobrand/manifest.json'))).toBe(true);
    expect(ctx.out.collected['generated']).toBe(true);
  });

  it('all or nothing: a version missing for one package installs nothing', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0', '@solobrand/db': '0.1.0' });
    const runner = fakeRunner();
    const fetch: FetchLike = (url) =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url.includes('db') ? { 'dist-tags': { latest: '0.1.0' }, versions: { '0.1.0': {} } } : { 'dist-tags': { latest: '0.2.0' }, versions: { '0.1.0': {}, '0.2.0': {} } }) });
    const ctx = makeCtx(cwd);
    expect(await makeUpgradeCommand({ runner, fetch, env }).run(ctx)).toBe(1);
    expect(runner.calls).toEqual([]);
    expect(ctx.text()).toContain('@solobrand/db');
  });

  it('node_modules ahead of (or behind) the pins of package.json: refuses and changes nothing, instead of «already at x»', async () => {
    const cwd = app({ '@solobrand/core': '0.2.0' }, { 'app.json': spec });
    // A branch on 0.1.0 checked out over node_modules of 0.2.0, without npm ci.
    writeFiles(cwd, { 'package.json': JSON.stringify({ dependencies: { '@solobrand/core': '0.1.0' }, devDependencies: { '@solobrand/cli': '0.2.0' } }) });
    const before = readFileSync(join(cwd, 'app.json'), 'utf8');
    const runner = fakeRunner();
    const ctx = makeCtx(cwd, [], { to: '0.2.0' });
    expect(await makeUpgradeCommand({ fetch: registry(['0.1.0', '0.2.0']), env, runner, cliVersion: () => '0.2.0' }).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('@solobrand/core (package.json 0.1.0, node_modules 0.2.0)');
    expect(ctx.text()).toContain('npm ci');
    expect(runner.calls).toEqual([]);
    expect(readFileSync(join(cwd, 'app.json'), 'utf8')).toBe(before);
    // A range (^) is not a pin: what is installed counts, as before.
    writeFiles(cwd, { 'package.json': JSON.stringify({ dependencies: { '@solobrand/core': '^0.1.0' }, devDependencies: { '@solobrand/cli': '0.2.0' } }) });
    expect(await makeUpgradeCommand({ fetch: registry(['0.1.0', '0.2.0']), env, runner, cliVersion: () => '0.2.0' }).run(makeCtx(cwd, [], { to: '0.2.0', 'dry-run': true }))).toBe(0);
  });

  it('--to, --dry-run, already there, bad version, no target, registry failing, npm failing', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0' });
    const fetch = registry(['0.1.0', '0.2.0', '0.3.0']);
    const dry = makeCtx(cwd, [], { to: '0.2.0', 'dry-run': true });
    const runner = fakeRunner();
    expect(await makeUpgradeCommand({ runner, fetch, env }).run(dry)).toBe(0);
    expect(dry.out.collected['target']).toBe('0.2.0');
    expect(runner.calls).toEqual([]);
    expect(await makeUpgradeCommand({ runner, fetch, env }).run(makeCtx(cwd, [], { to: '0.1.0' }))).toBe(0);
    expect(await makeUpgradeCommand({ runner, fetch, env }).run(makeCtx(cwd, [], { to: 'latest' }))).toBe(2);
    expect(await makeUpgradeCommand({ runner, fetch: registry([], null), env }).run(makeCtx(cwd))).toBe(1);
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.2.0'], '0.2.0', ['@solobrand/cli']), env }).run(makeCtx(cwd))).toBe(1);
    expect(await makeUpgradeCommand({ runner: fakeRunner(() => ({ code: 1 })), fetch, env }).run(makeCtx(cwd))).toBe(1);
    expect(await makeUpgradeCommand({ runner, fetch, env }).run(makeCtx(tempDir()))).toBe(1);
    const bare = tempDir();
    writeFiles(bare, { 'package.json': '{}' });
    expect(await makeUpgradeCommand({ runner, fetch, env }).run(makeCtx(bare))).toBe(0);
  });

  it('security: a codemod outside its package is refused; a throwing codemod stops the upgrade', async () => {
    for (const [module, files] of [
      ['../../../evil.mjs', {}],
      ['./boom.mjs', { 'node_modules/@solobrand/core/boom.mjs': "export default () => { throw new Error('boom'); };" }],
    ] as const) {
      const cwd = app({ '@solobrand/core': '0.1.0' }, { 'evil.mjs': "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./pwned.txt', import.meta.url), 'x'); export default () => {};" });
      const runner = fakeRunner(() => {
        writeFiles(cwd, { ...files, 'node_modules/@solobrand/core/package.json': JSON.stringify({ version: '0.2.0', solobrand: { codemods: [{ version: '0.2.0', module }] } }) });
        return {};
      });
      const ctx = makeCtx(cwd);
      expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0']), env }).run(ctx)).toBe(1);
      expect(existsSync(join(cwd, 'pwned.txt'))).toBe(false);
      expect(ctx.out.collected['failedCodemod']).toBe('@solobrand/core@0.2.0');
    }
  });

  it('a regenerate failure (invalid app.json) fails the upgrade', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0' }, { 'app.json': '{}' });
    expect(await makeUpgradeCommand({ runner: fakeRunner(), fetch: registry(['0.1.0', '0.2.0']), env }).run(makeCtx(cwd))).toBe(1);
  });

  it('when @solobrand/cli moved, the NEW sb regenerates (the running one, 0.1.0, would stamp the old version)', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0' }, { 'app.json': spec });
    const runner = fakeRunner((call) => {
      if (call.args.includes('@solobrand/cli@0.2.0')) writeFiles(cwd, { 'node_modules/@solobrand/cli/package.json': JSON.stringify({ name: '@solobrand/cli', version: '0.2.0' }) });
      return {};
    });
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.1.0' }).run(makeCtx(cwd))).toBe(0);
    expect(runner.calls.at(-1)).toMatchObject({ cmd: 'npx', args: ['--no-install', 'sb', 'generate'] });
    const failing = fakeRunner((call) => {
      if (call.args.includes('@solobrand/cli@0.2.0')) writeFiles(cwd, { 'node_modules/@solobrand/cli/package.json': JSON.stringify({ name: '@solobrand/cli', version: '0.2.0' }) });
      return call.cmd === 'npx' ? { code: 3 } : {};
    });
    writeFiles(cwd, { 'node_modules/@solobrand/core/package.json': JSON.stringify({ version: '0.1.0' }) });
    expect(await makeUpgradeCommand({ runner: failing, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.1.0' }).run(makeCtx(cwd))).toBe(1);
  });

  it('the running sb is the one in node_modules: its version is read BEFORE the install replaces it', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0' }, { 'app.json': spec });
    const pkg = join(cwd, 'node_modules/@solobrand/cli/package.json');
    const runner = fakeRunner((call) => {
      if (call.args.includes('@solobrand/cli@0.2.0')) writeFiles(cwd, { 'node_modules/@solobrand/cli/package.json': JSON.stringify({ name: '@solobrand/cli', version: '0.2.0' }) });
      return {};
    });
    // Its package.json on disk, read lazily (what cliVersion() does): after the install it says 0.2.0.
    const running = () => (JSON.parse(readFileSync(pkg, 'utf8')) as { version: string }).version;
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: running }).run(makeCtx(cwd))).toBe(0);
    expect(runner.calls.at(-1)).toMatchObject({ cmd: 'npx', args: ['--no-install', 'sb', 'generate'] });
  });

  it('an app with no model yet regenerates its plugin composition and manifest (sb generate --plugins)', async () => {
    const host = (f: string) => readFileSync(join(import.meta.dirname, '../../../../../templates/app/host', f), 'utf8');
    const files = {
      'app.json': JSON.stringify({ app: 'fresh', models: {} }),
      '.solobrand/manifest.json': JSON.stringify({ version: 1, framework: '0.1.0', spec: '', files: {} }),
      'app/plugins.generated.ts': "// old\nexport const plugins = { framework: '0.1.0' };\n",
      ...Object.fromEntries(['package.json', 'api.ts', 'http.ts', 'i18n.ts', 'plugins.ts', 'team.ts'].map((f) => [`host/${f}`, host(f)])),
    };
    // The new sb is another version than this one: it regenerates (npx), with --plugins.
    const moved = app({ '@solobrand/core': '0.1.0' }, files);
    const runner = fakeRunner((call) => {
      if (call.args.includes('@solobrand/cli@0.2.0')) writeFiles(moved, { 'node_modules/@solobrand/cli/package.json': JSON.stringify({ name: '@solobrand/cli', version: '0.2.0' }) });
      return {};
    });
    const ctx = makeCtx(moved);
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.1.0' }).run(ctx)).toBe(0);
    expect(runner.calls.at(-1)).toMatchObject({ cmd: 'npx', args: ['--no-install', 'sb', 'generate', '--plugins'] });
    expect(ctx.out.collected['generated']).toBe(true);
    // This sb is the new one: it composes in process.
    const here = app({ '@solobrand/core': '0.1.0' }, files);
    const local = makeCtx(here);
    expect(await makeUpgradeCommand({ runner: fakeRunner(), fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.2.0' }).run(local)).toBe(0);
    expect(readFileSync(join(here, 'app/plugins.generated.ts'), 'utf8')).toContain('definePlugins');
    expect(readFileSync(join(here, 'app/plugins.generated.ts'), 'utf8')).not.toContain('// old');
    expect((JSON.parse(readFileSync(join(here, '.solobrand/manifest.json'), 'utf8')) as { files: Record<string, unknown> }).files['app/plugins.generated.ts']).toBeDefined();
    expect(local.out.collected['generated']).toBe(true);
  });

  it('an app with no model yet (as sb new leaves it) upgrades without regenerating', async () => {
    const cwd = app({ '@solobrand/core': '0.1.0' }, { 'app.json': JSON.stringify({ app: 'fresh', models: {} }) });
    const ctx = makeCtx(cwd);
    expect(await makeUpgradeCommand({ runner: fakeRunner(), fetch: registry(['0.1.0', '0.2.0']), env }).run(ctx)).toBe(0);
    expect(ctx.out.collected['generated']).toBe(false);
  });

  it('P24-144: already at the target but the generated files say an older version (an sb ≤0.1.20 regenerated with its old generator): the new sb regenerates, nothing is installed', async () => {
    const files = { 'app.json': spec, '.solobrand/manifest.json': JSON.stringify({ version: 1, framework: '0.1.0', spec: '', files: {} }) };
    const cwd = app({ '@solobrand/core': '0.2.0' }, files);
    const runner = fakeRunner();
    const ctx = makeCtx(cwd);
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.1.0' }).run(ctx)).toBe(0);
    expect(runner.calls.map((c) => [c.cmd, ...c.args])).toEqual([['npx', '--no-install', 'sb', 'generate']]);
    expect(ctx.out.collected['generated']).toBe(true);
    expect(ctx.text()).toContain('0.1.0');
    // --dry-run only says so.
    const dry = fakeRunner();
    const dctx = makeCtx(cwd, [], { 'dry-run': true });
    expect(await makeUpgradeCommand({ runner: dry, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.1.0' }).run(dctx)).toBe(0);
    expect(dry.calls).toEqual([]);
    expect(dctx.out.collected['stale']).toBe(true);
    // Up to date: nothing runs.
    const fresh = app({ '@solobrand/core': '0.2.0' }, { ...files, '.solobrand/manifest.json': JSON.stringify({ version: 1, framework: '0.2.0', spec: '', files: {} }) });
    const none = fakeRunner();
    const fctx = makeCtx(fresh);
    expect(await makeUpgradeCommand({ runner: none, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.2.0' }).run(fctx)).toBe(0);
    expect(none.calls).toEqual([]);
    expect(fctx.out.collected['generated']).toBe(false);
  });

  it('P24-167/H-12: app.json\'s framework follows the upgrade; formatting kept, newer or odd ranges left alone', async () => {
    const write = (text: string): string => {
      const cwd = tempDir();
      writeFiles(cwd, { 'app.json': text });
      return cwd;
    };
    const old = '{\n  "app": "shop",\n  "framework": "^0.1.3",\n  "plugins": { "x": { "framework": "^0.1.3" } }\n}\n';
    const cwd = write(old);
    expect(await bumpAppJsonFramework(cwd, '0.1.27')).toBe('^0.1.3');
    expect(readFileSync(join(cwd, 'app.json'), 'utf8')).toBe(old.replace('"framework": "^0.1.3",', '"framework": "^0.1.27",'));
    expect(await bumpAppJsonFramework(cwd, '0.1.27')).toBeNull();
    for (const range of ['^0.2.0', '*', '>=0.1 <0.2', '0.1.x']) {
      const c = write(JSON.stringify({ app: 'a', framework: range }));
      expect(await bumpAppJsonFramework(c, '0.1.27')).toBeNull();
    }
    expect(await bumpAppJsonFramework(write('{ "app": "a" }'), '0.1.27')).toBeNull();
    expect(await bumpAppJsonFramework(write('{ nope'), '0.1.27')).toBeNull();
    expect(await bumpAppJsonFramework(tempDir(), '0.1.27')).toBeNull();
    expect(await bumpAppJsonFramework(write('{ "framework": "~0.1.3" }'), '0.1.27')).toBe('~0.1.3');
  });

  it('P24-167/H-12: an app already on the target with an old app.json framework gets it bumped and regenerated', async () => {
    const files = { 'app.json': spec.replace(/\{/, '{\n  "framework": "^0.0.1",'), '.solobrand/manifest.json': JSON.stringify({ version: 1, framework: '0.2.0', spec: '', files: {} }) };
    const cwd = app({ '@solobrand/core': '0.2.0' }, files);
    const runner = fakeRunner();
    const ctx = makeCtx(cwd);
    expect(await makeUpgradeCommand({ runner, fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.2.0' }).run(ctx)).toBe(0);
    expect(JSON.parse(readFileSync(join(cwd, 'app.json'), 'utf8')).framework).toBe('^0.2.0');
    // The running sb is the target's: it regenerates in process (nothing to spawn), stamping 0.2.0's spec.
    expect(runner.calls).toEqual([]);
    expect(ctx.out.collected['generated']).toBe(true);
    expect(ctx.text()).toContain('^0.0.1');
    // --dry-run writes nothing.
    const dcwd = app({ '@solobrand/core': '0.2.0' }, files);
    expect(await makeUpgradeCommand({ runner: fakeRunner(), fetch: registry(['0.1.0', '0.2.0']), env, cliVersion: () => '0.2.0' }).run(makeCtx(dcwd, [], { 'dry-run': true }))).toBe(0);
    expect(JSON.parse(readFileSync(join(dcwd, 'app.json'), 'utf8')).framework).toBe('^0.0.1');
  });

  it('codemodsOf ignores junk and unknown starting versions', () => {
    const json = { solobrand: { codemods: [{ version: 'x', module: 'a' }, 3, { version: '1.0.0' }, { version: '1.0.0', module: 'b' }] } };
    expect(codemodsOf('p', '/d', json, '0.9.0', '1.0.0')).toEqual([{ package: 'p', version: '1.0.0', module: 'b', dir: '/d' }]);
    expect(codemodsOf('p', '/d', json, null, '1.0.0')).toEqual([]);
    expect(codemodsOf('p', '/d', { solobrand: { codemods: { '1.0.0': 3 } } }, '0.1.0', '1.0.0')).toEqual([]);
  });
});
