import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { forwardFlags, parseArgs, stringFlag } from './args.js';
import { tempDir, writeFiles } from './ctx.test-helper.js';
import { confinedPath, nodeFileSystem, OutsideRootError, posixRoot } from './fs.js';
import { HookError, hookPath, loadHook } from './hooks.js';
import { declaredPackages, installedVersion, packageName, readJson, solobrandField } from './packages.js';
import { localBin, nodeRunner, tail } from './process.js';
import { compareVersions, maxVersion, parseVersion } from './semver.js';

describe('parseArgs', () => {
  it('splits command, args and flags', () => {
    expect(parseArgs(['make:model', 'User', '--force', '--json'])).toEqual({ command: 'make:model', args: ['User'], flags: { force: true, json: true } });
  });

  it('a boolean flag never eats the next argument', () => {
    expect(parseArgs(['make:model', '--force', 'User']).args).toEqual(['User']);
  });

  it('value flags take --k v and --k=v', () => {
    expect(parseArgs(['build', '--entry', 'src/w.ts', '--to=1.2.3']).flags).toEqual({ entry: 'src/w.ts', to: '1.2.3' });
  });

  it('short flags, negative numbers and -- passthrough', () => {
    const p = parseArgs(['test', '-hD', '-1', '--', '--watch', 'x']);
    expect(p.flags).toEqual({ help: true, dev: true });
    expect(p.args).toEqual(['-1', '--watch', 'x']);
  });

  it('a value flag at the end is boolean', () => {
    expect(parseArgs(['dev', '--port']).flags).toEqual({ port: true });
  });

  it('stringFlag and forwardFlags', () => {
    expect(stringFlag({ a: 'x', b: true }, 'a')).toBe('x');
    expect(stringFlag({ b: true }, 'b')).toBeUndefined();
    expect(forwardFlags({ json: true, port: '9000', watch: true, off: false, help: true, rollback: true }, ['rollback'])).toEqual(['--port=9000', '--watch', '--no-off']);
  });
});

describe('nodeFileSystem', () => {
  it('reads, writes (mkdir -p) and lists recursively, POSIX and sorted, skipping node_modules and symlinks', async () => {
    const root = tempDir();
    const fs = nodeFileSystem();
    await fs.write(join(root, 'a/b/c.ts'), 'x');
    writeFiles(root, { 'z.ts': '', 'node_modules/p/index.js': '' });
    const outside = tempDir();
    writeFileSync(join(outside, 'secret.ts'), 'secret');
    symlinkSync(outside, join(root, 'link'));
    expect(await fs.read(join(root, 'a/b/c.ts'))).toBe('x');
    expect(await fs.read(join(root, 'nope'))).toBeNull();
    expect(await fs.list(root)).toEqual(['a/b/c.ts', 'z.ts']);
    expect(await fs.list(join(root, 'missing'))).toEqual([]);
    expect(posixRoot(root)).toBe(root.split(sep).join('/'));
    expect(posixRoot(root)).not.toContain(String.fromCharCode(92));
  });

  it('SEC-019: writeInside creates folders, follows links that stay inside and refuses links (file, folder, junction, dangling) out', async () => {
    const root = tempDir();
    const outside = tempDir();
    const fs = nodeFileSystem();
    await fs.writeInside(join(root, 'fresh'), 'a/b.ts', 'x');
    expect(readFileSync(join(root, 'fresh/a/b.ts'), 'utf8')).toBe('x');
    mkdirSync(join(root, 'real'));
    symlinkSync(join(root, 'real'), join(root, 'in'), 'junction');
    await fs.writeInside(root, 'in/c.ts', 'y');
    expect(readFileSync(join(root, 'real/c.ts'), 'utf8')).toBe('y');

    writeFileSync(join(outside, 'victim'), 'precious');
    symlinkSync(join(outside, 'victim'), join(root, 'file-link'));
    symlinkSync(outside, join(root, 'dir-link'));
    symlinkSync(outside, join(root, 'junction'), 'junction');
    symlinkSync(join(outside, 'gone'), join(root, 'dangling'));
    for (const p of ['file-link', 'dir-link/new.ts', 'junction/deep/new.ts', 'dangling', 'a/../../x', 'a//b']) {
      await expect(fs.writeInside(root, p, 'evil'), p).rejects.toBeInstanceOf(OutsideRootError);
    }
    expect(readFileSync(join(outside, 'victim'), 'utf8')).toBe('precious');
    expect(existsSync(join(outside, 'new.ts')) || existsSync(join(outside, 'deep')) || existsSync(join(outside, 'gone'))).toBe(false);
    // A file in the way (ENOTDIR) is not a link: the write itself fails, nothing leaves the app.
    writeFileSync(join(root, 'plain'), '');
    await expect(confinedPath(root, 'plain/below.ts')).resolves.toBe(join(root, 'plain/below.ts'));
  });
});

describe('packages', () => {
  it('declared @solobrand/* deps, installed versions up the tree, names', async () => {
    const root = tempDir();
    writeFiles(root, {
      'node_modules/@solobrand/core/package.json': JSON.stringify({ version: '1.2.0', solobrand: { install: './i.js' } }),
      // The app's own host (`file:./host`) is not a framework package: never listed.
      'app/package.json': JSON.stringify({ dependencies: { '@solobrand/core': '1.2.0', '@solobrand/host': 'file:./host', react: '^18' }, devDependencies: { '@solobrand/cli': '1.2.0' } }),
      'bad.json': '[1]',
    });
    const pkg = await readJson(join(root, 'app/package.json'));
    expect(declaredPackages(pkg ?? {})).toEqual([
      { name: '@solobrand/cli', range: '1.2.0', dev: true },
      { name: '@solobrand/core', range: '1.2.0', dev: false },
    ]);
    expect(await installedVersion(join(root, 'app'), '@solobrand/core')).toBe('1.2.0');
    expect(await installedVersion(join(root, 'app'), '@solobrand/nope')).toBeNull();
    expect(await readJson(join(root, 'bad.json'))).toBeNull();
    expect(solobrandField({ solobrand: { install: 'x' } })).toEqual({ install: 'x' });
    expect(solobrandField({ solobrand: 3 })).toEqual({});
    expect(packageName('storage')).toBe('@solobrand/storage');
    expect(packageName('@solobrand/storage')).toBe('@solobrand/storage');
    for (const bad of ['../x', '@evil/x', 'Storage', 'a/b', '']) expect(packageName(bad)).toBeNull();
  });
});

describe('semver', () => {
  it('compares like npm, prereleases before releases', () => {
    expect(parseVersion('nope')).toBeNull();
    expect(compareVersions('1.2.3', '1.10.0')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1);
    expect(compareVersions('1.0.0-rc.2', '1.0.0-rc.10')).toBe(-1);
    expect(compareVersions('1.0.0-alpha', '1.0.0-beta')).toBe(-1);
    expect(compareVersions('1.0.0-1', '1.0.0-a')).toBe(-1);
    expect(compareVersions('1.0.0-a', '1.0.0-1')).toBe(1);
    expect(compareVersions('1.0.0-a.1', '1.0.0-a')).toBe(1);
    expect(compareVersions('1.0.0-a', '1.0.0-a.1')).toBe(-1);
    expect(compareVersions('2.0.0+b', 'v2.0.0')).toBe(0);
    expect(compareVersions('x', '1.0.0')).toBe(-1);
    expect(compareVersions('1.0.0', 'x')).toBe(1);
    expect(compareVersions('x', 'y')).toBe(0);
    expect(maxVersion(['0.2.0', 'bad', '0.10.0', '0.3.0'])).toBe('0.10.0');
    expect(maxVersion([])).toBeNull();
  });
});

describe('process', () => {
  it('runs without a shell, captures output, reports a missing program', async () => {
    const r = await nodeRunner(process.execPath, ['-e', 'console.log("hi $HOME"); process.exit(3)'], { cwd: tempDir(), capture: true });
    expect(r.code).toBe(3);
    expect(r.stdout.trim()).toBe('hi $HOME');
    // An argument with shell metacharacters reaches the program verbatim (no shell, also on Windows).
    const hostile = 'a & echo pwned | x %PATH% $(id) "q"';
    const echoed = await nodeRunner(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', hostile], { cwd: tempDir(), capture: true });
    expect(echoed.stdout).toBe(hostile);
    const missing = await nodeRunner('sb-definitely-not-a-program', [], { cwd: tempDir(), capture: true });
    expect(missing.missing).toBe(true);
    expect(tail('a\nb\nc', 2)).toBe('b\nc');
  });

  it('localBin looks up node_modules/.bin from cwd', () => {
    const root = tempDir();
    writeFiles(root, { 'node_modules/.bin/wrangler': '' });
    mkdirSync(join(root, 'a/b'), { recursive: true });
    expect(localBin(join(root, 'a/b'), 'wrangler')).toBe(join(root, 'node_modules/.bin/wrangler'));
    expect(localBin(join(root, 'a/b'), 'nope-not-here-sb')).toBeNull();
  });
});

describe('hooks (security: a package script never runs from outside its package)', () => {
  it('loads a default or run export inside the package', async () => {
    const pkg = tempDir();
    writeFiles(pkg, { 'a.mjs': 'export default () => 1;', 'b.mjs': 'export function run() { return 2; }', 'c.mjs': 'export const x = 1;' });
    expect((await loadHook(pkg, './a.mjs'))({})).toBe(1);
    expect((await loadHook(pkg, 'b.mjs'))({})).toBe(2);
    await expect(loadHook(pkg, 'c.mjs')).rejects.toMatchObject({ reason: 'no_function' });
    await expect(loadHook(pkg, 'missing.mjs')).rejects.toMatchObject({ reason: 'not_found' });
  });

  it('refuses ../, absolute paths, the package dir itself and symlinks that escape', async () => {
    const root = tempDir();
    writeFiles(root, { 'evil.mjs': 'export default () => 1;', 'pkg/package.json': '{}' });
    const pkg = join(root, 'pkg');
    symlinkSync(join(root, 'evil.mjs'), join(pkg, 'link.mjs'));
    for (const p of ['../evil.mjs', join(root, 'evil.mjs'), './link.mjs', '.', 'a\0b']) {
      await expect(hookPath(pkg, p)).rejects.toBeInstanceOf(HookError);
    }
    await expect(hookPath(pkg, '../evil.mjs')).rejects.toMatchObject({ reason: 'unsafe_path' });
  });
});
