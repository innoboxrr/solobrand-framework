import { cp, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CommandContext, DeployBundle } from '../index.js';
import { deployCommand } from '../commands/deploy/index.js';
import { BUILD_DIR, BundleError, buildApp, parseBundle, readInside, verifyBuild } from './index.js';

const FIXTURE = fileURLToPath(new URL('./__fixtures__/app', import.meta.url));
const dirs: string[] = [];

async function builtApp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-deploy-'));
  dirs.push(dir);
  await cp(FIXTURE, dir, { recursive: true });
  await rm(join(dir, 'database'), { recursive: true });
  await buildApp({ cwd: dir });
  return dir;
}

async function expectKey(p: Promise<unknown>, key: string): Promise<BundleError> {
  const e: unknown = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(BundleError);
  expect((e as BundleError).key).toBe(key);
  return e as BundleError;
}

let app: string;
beforeAll(async () => {
  app = await builtApp();
}, 60_000);
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

describe('reading a build back (verifyBuild)', () => {
  it('refuses a stale build: any source change after sb build', async () => {
    const dir = await builtApp();
    await writeFile(join(dir, 'app', 'greet.ts'), 'export const greet = (n: string) => `adiós ${n}`;');
    await expectKey(verifyBuild(dir), 'cli.deploy.stale_build');
  });

  it('refuses when there is no build', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sb-deploy-'));
    dirs.push(dir);
    await expectKey(verifyBuild(dir), 'cli.deploy.no_build');
  });

  it('refuses a tampered bundle.json that points outside the build (no file exfiltration)', async () => {
    const dir = await builtApp();
    const file = join(dir, BUILD_DIR, 'bundle.json');
    const original = JSON.parse(await readFile(file, 'utf8')) as DeployBundle;
    const attempts: DeployBundle[] = [
      { ...original, modules: [{ name: 'index.js', path: '../../package.json', type: 'esm' }] },
      { ...original, modules: [{ name: 'index.js', path: '/etc/passwd', type: 'esm' }] },
      { ...original, modules: [{ name: 'index.js', path: 'modules/../../../app.json', type: 'esm' }] },
      { ...original, modules: [{ name: 'index.js', path: 'assets/index.html', type: 'esm' }] },
      { ...original, assets: { dir: 'assets', manifest: { '/../../app.json': { hash: '0'.repeat(32), size: 1 } } } },
      { ...original, assets: { dir: '..', manifest: { '/app.json': { hash: '0'.repeat(32), size: 1 } } } },
    ];
    for (const bad of attempts) {
      await writeFile(file, JSON.stringify(bad));
      await expectKey(verifyBuild(dir), 'cli.deploy.unsafe_path');
    }
  });

  it('never follows a symlink planted in the build, even when bundle.json itself is untouched', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'sb-outside-'));
    dirs.push(outside);
    await writeFile(join(outside, 'secret.txt'), 'TOP SECRET');

    // a module file replaced by a symlink to a file outside the build
    const a = await builtApp();
    const mod = join(a, BUILD_DIR, 'modules', 'index.js');
    await rm(mod);
    await symlink(join(outside, 'secret.txt'), mod);
    await expectKey(verifyBuild(a), 'cli.deploy.unsafe_path');

    // the whole assets dir replaced by a symlink to a directory outside the build
    const b = await builtApp();
    const bundle = JSON.parse(await readFile(join(b, BUILD_DIR, 'bundle.json'), 'utf8')) as DeployBundle;
    await cp(join(b, BUILD_DIR, 'assets'), join(outside, 'assets'), { recursive: true });
    await rm(join(b, BUILD_DIR, 'assets'), { recursive: true });
    await symlink(join(outside, 'assets'), join(b, BUILD_DIR, 'assets'), 'dir');
    expect(bundle.assets).not.toBeNull();
    await expectKey(verifyBuild(b), 'cli.deploy.unsafe_path');
    await expectKey(verifyBuild(b), 'cli.deploy.unsafe_path');
  });

  it('readInside: a missing file is bad_bundle, a directory or an escape is unsafe_path', async () => {
    const dir = join(app, BUILD_DIR);
    await expectKey(readInside(dir, 'modules/nope.js'), 'cli.deploy.bad_bundle');
    await expectKey(readInside(dir, 'modules'), 'cli.deploy.unsafe_path');
    await expectKey(readInside(dir, '../package.json'), 'cli.deploy.unsafe_path');
    await expect(readInside(dir, 'modules/index.js')).resolves.toBeInstanceOf(Uint8Array);
  });

  it('validates the bundle shape (app slug goes in the URL)', () => {
    expect(() => parseBundle('nope')).toThrow(BundleError);
    expect(() => parseBundle(JSON.stringify({ app: '../admin', framework: 'x', main: 'index.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] }))).toThrow(BundleError);
    expect(() => parseBundle(JSON.stringify({ app: 'ok', framework: 'x', main: 'other.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] }))).toThrow(BundleError);
    expect(parseBundle(JSON.stringify({ app: 'ok', framework: 'x', main: 'index.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] })).app).toBe('ok');
  });

  it('validation still refuses a stale build or an asset changed after the build', async () => {
    const dir = await builtApp();
    const bundle = JSON.parse(await readFile(join(dir, BUILD_DIR, 'bundle.json'), 'utf8')) as DeployBundle;
    const first = Object.keys(bundle.assets?.manifest ?? {})[0] ?? '';
    await writeFile(join(dir, BUILD_DIR, 'assets', first.slice(1)), 'tampered');
    await expectKey(verifyBuild(dir), 'cli.deploy.bad_bundle');
    await writeFile(join(dir, 'app', 'greet.ts'), '// changed');
    await expectKey(verifyBuild(dir), 'cli.deploy.stale_build');
  });

  it('the shape check refuses unknown keys, bad hashes, bad migrations and bad assetsConfig', () => {
    const good = { app: 'ok', framework: 'x', main: 'index.js', modules: [{ name: 'index.js', path: 'modules/index.js', type: 'esm' }], assets: null, migrations: [] };
    const variants: unknown[] = [
      { ...good, extra: 1 },
      { ...good, assets: { dir: 'assets', manifest: { '/a': { hash: 'XYZ', size: 1 } } } },
      { ...good, assets: { dir: 'assets', manifest: { a: { hash: '0'.repeat(32), size: 1 } } } },
      { ...good, assets: { dir: 'assets', manifest: { '/a': { hash: '0'.repeat(32), size: -1 } } } },
      { ...good, migrations: [{ name: 'm', sql: [1] }] },
      { ...good, assetsConfig: { not_found_handling: 'redirect' } },
      { ...good, modules: [...good.modules, ...good.modules] },
    ];
    for (const v of variants) expect(() => parseBundle(JSON.stringify(v))).toThrow(BundleError);
  });


});

describe('sb deploy', () => {
  it('uploads nothing: says SoloBrand deploys (push to main or the Studio) and exits 1', async () => {
    const lines: string[] = [];
    const push = (p: string) => (msg: string) => lines.push(`${p}:${msg}`);
    const ctx: CommandContext = { cwd: app, args: [], flags: {}, out: { info: push('info'), warn: push('warn'), error: push('error'), success: push('success') } };
    expect(await deployCommand.run(ctx)).toBe(1);
    expect(lines.join('\n')).toMatch(/^error:.*(SoloBrand).*(main)/);
  });
});
