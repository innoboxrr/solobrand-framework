import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createSchema } from '@solobrand/db';
import type { CommandContext, DeployBundle } from '../index.js';
import { buildCommand } from '../commands/build/index.js';
import {
  BUILD_DIR,
  SOURCEMAPS_DIR,
  BundleError,
  appName,
  assetHash,
  buildApp,
  buildAssetsManifest,
  bundleMessages,
  collectMigrations,
  compileMigrations,
  defaultSchemaFactory,
  resolveEntry,
  resolveSchemaFactory,
  sourceFingerprint,
  translate,
  workerSha256,
  type SchemaFactory,
} from './index.js';

const FIXTURE = fileURLToPath(new URL('./__fixtures__/app', import.meta.url));
const schemaFactory = createSchema as unknown as SchemaFactory;
const dirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-build-'));
  dirs.push(dir);
  return dir;
}

async function fixtureApp(keep = dirs): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sb-build-'));
  keep.push(dir);
  await cp(FIXTURE, dir, { recursive: true });
  return dir;
}

afterEach(async () => {
  while (dirs.length > 0) await rm(dirs.pop() ?? '', { recursive: true, force: true });
});

async function expectBundleError(p: Promise<unknown>, key: string): Promise<BundleError> {
  const e: unknown = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(BundleError);
  expect((e as BundleError).key).toBe(key);
  return e as BundleError;
}

describe('sb build over the fixture app (real esbuild + Vite)', () => {
  let app: string;
  let bundle: DeployBundle;
  const kept: string[] = [];
  afterAll(async () => {
    for (const d of kept) await rm(d, { recursive: true, force: true });
  });

  beforeAll(async () => {
    app = await fixtureApp(kept);
    ({ bundle } = await buildApp({ cwd: app, createSchema: schemaFactory }));
  }, 60_000);

  it('writes bundle.json matching DeployBundle with the default assetsConfig', async () => {
    const onDisk = JSON.parse(await readFile(join(app, BUILD_DIR, 'bundle.json'), 'utf8')) as DeployBundle;
    expect(onDisk).toEqual(bundle);
    expect(bundle.app).toBe('bookings');
    expect(bundle.main).toBe('index.js');
    expect(bundle.framework).toMatch(/^@solobrand\/core@\d+\.\d+\.\d+/);
    expect(bundle.framework).not.toBe('@solobrand/core@0.0.0');
    const built = Object.keys(bundle.assets?.manifest ?? {}).filter((f) => f.startsWith('/assets/')).map((f) => `!${f}`);
    const rules = bundle.assetsConfig?.run_worker_first ?? [];
    expect(bundle.assetsConfig?.not_found_handling).toBe('single-page-application');
    expect(rules.slice(0, 5)).toEqual(['/api/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email', '/assets/*']);
    expect([...rules.slice(5)].sort()).toEqual(built.sort());
  });

  it('bundles the Worker as minified ESM chunks; source maps next to the build, never in it (FRAMEWORK-ISSUES #15)', async () => {
    expect(bundle.modules[0]).toEqual({ name: 'index.js', path: 'modules/index.js', type: 'esm' });
    expect(bundle.modules.length).toBeGreaterThan(1); // the dynamic import became a chunk
    for (const m of bundle.modules) expect(m.type).toBe('esm');
    // Every file in modules/ is a declared module: the platform refuses undeclared files.
    const files = await readdir(join(app, BUILD_DIR, 'modules'));
    expect(files.sort()).toEqual(bundle.modules.map((m) => m.name).sort());
    expect(await readdir(join(app, SOURCEMAPS_DIR))).toContain('index.js.map');
    const main = await readFile(join(app, BUILD_DIR, 'modules', 'index.js'), 'utf8');
    expect(main).toMatch(/export\s*\{/);
    expect(main).not.toContain('\n  '); // minified
    const map = JSON.parse(await readFile(join(app, SOURCEMAPS_DIR, 'index.js.map'), 'utf8')) as { sources: string[] };
    expect(map.sources.some((x) => x.endsWith('greet.ts'))).toBe(true);
    expect(bundle.modules.some((m) => m.name.endsWith('.map'))).toBe(false); // maps stay local, not uploaded as modules
  });

  it('the bundled Worker actually serves', async () => {
    const mod = (await import(join(app, BUILD_DIR, 'modules', 'index.js'))) as { default: { fetch(r: Request): Promise<Response> } };
    const res = await mod.default.fetch(new Request('https://x.test/api/hello'));
    expect(await res.text()).toBe('hola mundo');
  });

  it('builds web/ with Vite into assets/ and hashes every file as Cloudflare wants', async () => {
    expect(bundle.assets?.dir).toBe('assets');
    const manifest = bundle.assets?.manifest ?? {};
    expect(Object.keys(manifest)).toContain('/index.html');
    expect(Object.keys(manifest).some((k) => /^\/assets\/.+\.js$/.test(k))).toBe(true);
    for (const [path, entry] of Object.entries(manifest)) {
      const bytes = await readFile(join(app, BUILD_DIR, 'assets', path.slice(1)));
      expect(entry.size).toBe(bytes.byteLength);
      expect(entry.hash).toBe(createHash('sha256').update(bytes).digest('hex').slice(0, 32));
      expect(entry.hash).toMatch(/^[0-9a-f]{32}$/);
    }
  });

  it('collects the migrations as SQL, sorted by name, schema state carried forward', () => {
    expect(bundle.migrations.map((m) => m.name)).toEqual(['2026_11_27_100000_create_bookings', '2026_11_28_090000_add_notes_to_bookings']);
    expect(bundle.migrations[0]?.sql.join('\n')).toMatch(/CREATE TABLE "bookings"/);
    expect(bundle.migrations[1]?.sql.join('\n')).toMatch(/ALTER TABLE "bookings" ADD COLUMN "notes"/);
  });

  it('cleans its scratch files', async () => {
    // build/ is the bundle, sourcemaps/ the Worker's maps (kept locally, never uploaded); no tmp/ left behind.
    await expect(readdir(join(app, '.solobrand')).then((x) => x.sort())).resolves.toEqual(['build', 'sourcemaps']);
  });
});

describe('Cloudflare limits are enforced before bundle.json is written', () => {
  it('refuses more than the max asset files', async () => {
    const dir = await tempDir();
    for (const n of ['a', 'b', 'c']) await writeFile(join(dir, n), n);
    await expectBundleError(buildAssetsManifest(dir, { maxAssetFiles: 2, maxAssetBytes: 10, maxCodeBytes: 10 }), 'cli.build.too_many_assets');
    await expect(buildAssetsManifest(dir, { maxAssetFiles: 3, maxAssetBytes: 10, maxCodeBytes: 10 })).resolves.toBeDefined();
  });

  it('refuses an asset over the per-file size', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'big.bin'), new Uint8Array(11));
    const e = await expectBundleError(buildAssetsManifest(dir, { maxAssetFiles: 10, maxAssetBytes: 10, maxCodeBytes: 10 }), 'cli.build.asset_too_large');
    expect(e.params['path']).toBe('big.bin');
  });

  it('refuses Worker code over the max and leaves no bundle.json', async () => {
    const app = await fixtureApp();
    await expectBundleError(
      buildApp({ cwd: app, createSchema: schemaFactory, web: async () => {}, limits: { maxAssetFiles: 10, maxAssetBytes: 10, maxCodeBytes: 50 } }),
      'cli.build.code_too_large',
    );
    await expect(readFile(join(app, BUILD_DIR, 'bundle.json'))).rejects.toThrow();
  });

  it('refuses symlinks in the built assets (could ship files from outside the build)', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'secret'), 'x');
    await mkdir(join(dir, 'out'));
    await symlink(join(dir, 'secret'), join(dir, 'out', 'leak.txt'));
    await expectBundleError(buildAssetsManifest(join(dir, 'out')), 'cli.build.unsafe_asset');
  });

  it('the real limits are Cloudflare\'s', async () => {
    const { LIMITS } = await import('./limits.js');
    expect(LIMITS).toEqual({ maxAssetFiles: 100_000, maxAssetBytes: 26_214_400, maxCodeBytes: 67_108_864 });
  });

  it('manifest keys are sorted /paths and hash is sha256[0:32]', async () => {
    const dir = await tempDir();
    await mkdir(join(dir, 'z'));
    await writeFile(join(dir, 'z', 'b.css'), 'b');
    await writeFile(join(dir, 'a.txt'), 'a');
    const m = await buildAssetsManifest(dir);
    expect(Object.keys(m)).toEqual(['/a.txt', '/z/b.css']);
    expect(m['/a.txt']).toEqual({ hash: assetHash(new TextEncoder().encode('a')), size: 1 });
    expect(assetHash(new TextEncoder().encode('a'))).toBe('ca978112ca1bbdcafac231b39a23dc4d');
  });
});

describe('build inputs', () => {
  it('app name: app.json, else package.json without scope, else an error', async () => {
    const dir = await tempDir();
    await expectBundleError(appName(dir), 'cli.build.no_app_name');
    await writeFile(join(dir, 'package.json'), '{"name":"@acme/store"}');
    expect(await appName(dir)).toBe('store');
    await writeFile(join(dir, 'app.json'), '{"app":"bookings"}');
    expect(await appName(dir)).toBe('bookings');
  });

  it('entry: --entry, package.json solobrand.main, then the candidates', async () => {
    const dir = await tempDir();
    await expectBundleError(resolveEntry(dir), 'cli.build.no_entry');
    await mkdir(join(dir, 'app'));
    await writeFile(join(dir, 'app', 'worker.ts'), '');
    expect(await resolveEntry(dir)).toBe('app/worker.ts');
    await writeFile(join(dir, 'main.ts'), '');
    await writeFile(join(dir, 'package.json'), '{"solobrand":{"main":"main.ts"}}');
    expect(await resolveEntry(dir)).toBe('main.ts');
    await expectBundleError(resolveEntry(dir, 'nope.ts'), 'cli.build.no_entry');
  });

  it('an app without web/ or migrations builds a Worker-only bundle', async () => {
    const app = await fixtureApp();
    await rm(join(app, 'web'), { recursive: true });
    await rm(join(app, 'database'), { recursive: true });
    const { bundle } = await buildApp({ cwd: app });
    expect(bundle.assets).toBeNull();
    expect(bundle.migrations).toEqual([]);
  });

  it('a Worker that does not compile fails with esbuild\'s message', async () => {
    const app = await fixtureApp();
    await writeFile(join(app, 'src', 'worker.ts'), 'export default {{{');
    const e = await expectBundleError(buildApp({ cwd: app, web: async () => {} }), 'cli.build.worker_failed');
    expect(String(e.params['detail'])).toContain('worker.ts');
  });

  it('the fingerprint changes with any source byte and ignores build output', async () => {
    const app = await fixtureApp();
    const a = await sourceFingerprint(app);
    await mkdir(join(app, '.solobrand', 'build'), { recursive: true });
    await writeFile(join(app, '.solobrand', 'build', 'x'), 'x');
    await mkdir(join(app, 'node_modules'));
    await writeFile(join(app, 'node_modules', 'y'), 'y');
    expect(await sourceFingerprint(app)).toBe(a);
    await writeFile(join(app, 'app', 'greet.ts'), 'export const greet = (n: string) => n;');
    expect(await sourceFingerprint(app)).not.toBe(a);
  });
});

describe('migrations', () => {
  const m = (name: string) => ({ name, up: () => {}, down: () => {} });

  it('authMigrations go first, a module allMigrations wins, duplicates of one object are merged', () => {
    const users = m('0001_01_01_000000_create_users_table');
    const own = m('2026_11_27_100000_create_bookings');
    expect(collectMigrations({ migrations: [own], authMigrations: [users] }, 'f').map((x) => x.name)).toEqual([users.name, own.name]);
    expect(collectMigrations({ migrations: [own, users], authMigrations: [users] }, 'f')).toHaveLength(2);
    expect(collectMigrations({ allMigrations: [own], migrations: [users] }, 'f')).toEqual([own]);
  });

  it('two different migrations with one name are refused', () => {
    expect(() => collectMigrations({ migrations: [m('a'), m('a')] }, 'f')).toThrow(BundleError);
  });

  it('a module without a migrations array is refused', () => {
    expect(() => collectMigrations({}, 'f')).toThrow(BundleError);
    expect(() => collectMigrations({ migrations: [{ name: 'x' }] }, 'f')).toThrow(BundleError);
  });

  it('a migration whose up() is invalid fails with the db key', () => {
    const bad = { name: 'x', up: (s: unknown) => (s as { create(t: string, b: () => void): void }).create('bad name', () => {}), down: () => {} };
    let e: unknown;
    try {
      compileMigrations([bad], schemaFactory);
    } catch (x) {
      e = x;
    }
    expect((e as BundleError).key).toBe('cli.build.migration_sql_failed');
    expect(String((e as BundleError).params['detail'])).toContain('db.schema.invalid_identifier');
  });

  it('resolves createSchema from the app\'s installed @solobrand/db, or says it is missing', async () => {
    const dir = await tempDir();
    await writeFile(join(dir, 'package.json'), '{"name":"x"}');
    const pkg = join(dir, 'node_modules', '@solobrand', 'db');
    await mkdir(pkg, { recursive: true });
    await writeFile(join(pkg, 'package.json'), '{"name":"@solobrand/db","type":"module","exports":"./index.js"}');
    await writeFile(join(pkg, 'index.js'), 'export function createSchema(){ return { marker: true }; }');
    const factory = await resolveSchemaFactory(dir);
    expect(factory()).toEqual({ marker: true });
    await rm(pkg, { recursive: true });
    // no @solobrand/db in the app → the CLI's own createSchema, which really compiles
    expect(await resolveSchemaFactory(dir)).toBe(defaultSchemaFactory);
    // an app db without createSchema (another dir: ESM caches modules by URL)
    const old = await tempDir();
    await writeFile(join(old, 'package.json'), '{"name":"y"}');
    const oldPkg = join(old, 'node_modules', '@solobrand', 'db');
    await mkdir(oldPkg, { recursive: true });
    await writeFile(join(oldPkg, 'package.json'), '{"name":"@solobrand/db","type":"module","exports":"./index.js"}');
    await writeFile(join(oldPkg, 'index.js'), 'export const other = 1;');
    expect(await resolveSchemaFactory(old)).toBe(defaultSchemaFactory);
    const schema = defaultSchemaFactory();
    (schema as unknown as { create(t: string, b: (t: { id(): void }) => void): void }).create('x', (t) => t.id());
    expect(schema.toSql().join('')).toContain('CREATE TABLE "x"');
  });
});

describe('sb build command', () => {
  function ctx(cwd: string): { ctx: CommandContext; lines: string[] } {
    const lines: string[] = [];
    const push = (p: string) => (msg: string) => lines.push(`${p}:${msg}`);
    return { lines, ctx: { cwd, args: [], flags: {}, out: { info: push('info'), warn: push('warn'), error: push('error'), success: push('success') } } };
  }

  it('returns 1 with a translated error on failure', async () => {
    const dir = await tempDir();
    const { ctx: c, lines } = ctx(dir);
    expect(await buildCommand.run(c)).toBe(1);
    expect(lines[0]).toMatch(/^error:/);
    expect(lines[0]).not.toContain('cli.build.');
  });

  it('--worker-sha256: a mismatch or a bare flag is exit 1 with a translated error; the right hash builds', async () => {
    const app = await fixtureApp();
    await rm(join(app, 'database'), { recursive: true });
    const run = async (flags: Record<string, string | boolean>) => {
      const { ctx: c, lines } = ctx(app);
      const code = await buildCommand.run({ ...c, flags });
      return { code, line: lines[0] ?? '' };
    };
    const bad = await run({ 'worker-sha256': '0'.repeat(64) });
    expect(bad.code).toBe(1);
    expect(bad.line).toMatch(/^error:.*src\/worker\.ts/);
    expect((await run({ 'worker-sha256': true })).code).toBe(1);
    expect((await run({ 'worker-sha256': await workerSha256(join(app, 'src/worker.ts')) })).code).toBe(0);
  }, 60_000);

  it('returns 0 and reports what it built', async () => {
    const app = await fixtureApp();
    await rm(join(app, 'database'), { recursive: true });
    const { ctx: c, lines } = ctx(app);
    expect(await buildCommand.run(c)).toBe(0);
    expect(lines[0]).toMatch(/^success:.*\.solobrand\/build/);
  }, 30_000);

  // GitHub's Windows runners hand out an 8.3 temp dir (C:\Users\RUNNER~1\...): the app's path is
  // not its real path. A link to the app is the same situation on every OS.
  it('builds an app reached through a path that is not its real path', async () => {
    const app = await fixtureApp();
    await rm(join(app, 'database'), { recursive: true });
    const link = join(await tempDir(), 'linked-app');
    await symlink(app, link, process.platform === 'win32' ? 'junction' : 'dir');
    const { ctx: c, lines } = ctx(link);
    expect(await buildCommand.run(c)).toBe(0);
    expect(lines[0]).toMatch(/^success:/);
  }, 30_000);
});

describe('messages', () => {
  it('every key exists in es and en', () => {
    expect(Object.keys(bundleMessages.es).sort()).toEqual(Object.keys(bundleMessages.en).sort());
  });
  it('interpolates per locale', () => {
    expect(translate('cli.deploy.no_build', { dir: '.solobrand/build' }, 'es')).toBe('No hay build en .solobrand/build. Corre `sb build` primero.');
    expect(translate('cli.deploy.no_build', { dir: '.solobrand/build' }, 'en')).toBe('No build in .solobrand/build. Run `sb build` first.');
  });
});

describe('sb build --worker-sha256 (P24-240)', () => {
  it('builds only when src/worker.ts hashes (LF) to the approved sha256; refuses another entry and a bad value', async () => {
    const app = await fixtureApp();
    const good = await workerSha256(join(app, 'src/worker.ts'));
    // CRLF reads as LF: the same hash on Windows.
    const text = await readFile(join(app, 'src/worker.ts'), 'utf8');
    await writeFile(join(app, 'src/worker.ts'), text.replace(/\n/g, '\r\n'));
    expect(await workerSha256(join(app, 'src/worker.ts'))).toBe(good);
    await buildApp({ cwd: app, createSchema: schemaFactory, workerSha256: good.toUpperCase() });
    // A tampered worker: nothing is built (the old build is left alone, never a new one).
    await writeFile(join(app, 'src/worker.ts'), `${text}\nexport const leak = 1;\n`);
    await expectBundleError(buildApp({ cwd: app, createSchema: schemaFactory, workerSha256: good }), 'cli.build.worker_mismatch');
    // Another entry, even one with the right contents, is refused.
    await writeFile(join(app, 'src/other.ts'), text);
    await expectBundleError(buildApp({ cwd: app, createSchema: schemaFactory, entry: 'src/other.ts', workerSha256: good }), 'cli.build.worker_mismatch');
    await expectBundleError(buildApp({ cwd: app, createSchema: schemaFactory, workerSha256: 'nope' }), 'cli.build.worker_sha256_invalid');
  }, 60_000);
});
