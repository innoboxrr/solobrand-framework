import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { access, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DeployBundle } from '../index.js';
import { sourceFingerprint } from './fingerprint.js';
import { LIMITS, type Limits } from './limits.js';
import { buildAssetsManifest } from './manifest.js';
import { BundleError } from './messages.js';
import { collectMigrations, compileMigrations, loadMigrationsModule, resolveSchemaFactory, type SchemaFactory } from './migrations.js';
import { loadTypeScript, previewPlugin } from './preview.js';
import { createViteBuilder, viteBuilder, type WebBuilder } from './web.js';
import { bundleWorker } from './worker.js';
import { readWranglerConfig, REQUIRED_RUN_WORKER_FIRST, rulesForFiles, runWorkerFirst } from './wrangler.js';

/** Where `sb build` writes, relative to the app. */
export const BUILD_DIR = '.solobrand/build';
/** Where `sb build` keeps the Worker's source maps: next to the build, never inside it (not uploaded). */
export const SOURCEMAPS_DIR = '.solobrand/sourcemaps';
/** Sidecar next to bundle.json: what the build was made from (not part of DeployBundle). */
export const BUILD_INFO = 'build-info.json';

/**
 * `/auth/*` is the API, but the two pages an e-mail links to (reset password, verify
 * e-mail) are SPA routes: they must reach the static `index.html`, or every link in a
 * reset or verification mail answers 404/405 once deployed. Same list as the
 * template's `wrangler.jsonc` (a test keeps them equal). An app's own `wrangler.jsonc`
 * may add routes to it (`sb build` then deploys that list), never drop one.
 */
export const DEFAULT_ASSETS_CONFIG = {
  not_found_handling: 'single-page-application',
  run_worker_first: REQUIRED_RUN_WORKER_FIRST,
} as const satisfies NonNullable<DeployBundle['assetsConfig']>;

export const ENTRY_CANDIDATES = ['src/worker.ts', 'app/worker.ts', 'worker.ts', 'src/index.ts'] as const;
/** Where the app's migration list lives: `database/index.ts` (allMigrations, the template) first. */
export const MIGRATIONS_FILES = ['database/index.ts', 'database/migrations/index.ts'] as const;

export interface BuildOptions {
  readonly cwd: string;
  /** Worker entry, relative to cwd. Default: package.json `solobrand.main`, then ENTRY_CANDIDATES. */
  readonly entry?: string;
  readonly web?: WebBuilder;
  readonly createSchema?: SchemaFactory;
  readonly limits?: Limits;
  /**
   * P24-240: the sha256 (hex) of `src/worker.ts` with LF line ends, given by whoever does not run
   * the app's code (SoloBrand's verdict, the clean build job). Then the entry must be
   * `src/worker.ts` and hash to it, or the build stops before anything is written.
   */
  readonly workerSha256?: string;
  /** P24-212: the Studio's preview build (`data-sb-src` on the app's JSX + the Alt+click runtime). Never for production. */
  readonly preview?: boolean;
}

/** The Worker entry a trusted build compiles: never another file, whatever --entry or package.json say. */
export const TRUSTED_WORKER_ENTRY = 'src/worker.ts';

/** sha256 hex of a text file read with LF line ends (CRLF/CR → LF), as P24-240 fixes it. */
export async function workerSha256(path: string): Promise<string> {
  const text = (await readFile(path, 'utf8')).replace(/\r\n?/g, '\n');
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Refuses the build unless the entry is src/worker.ts and hashes to `expected` (P24-240). */
async function checkWorker(cwd: string, entry: string, expected: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/i.test(expected)) throw new BundleError('cli.build.worker_sha256_invalid', { value: expected.slice(0, 80) });
  const normalized = entry.replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalized !== TRUSTED_WORKER_ENTRY) throw new BundleError('cli.build.worker_mismatch', { entry: normalized });
  const actual = await workerSha256(join(cwd, TRUSTED_WORKER_ENTRY));
  if (actual !== expected.toLowerCase()) throw new BundleError('cli.build.worker_mismatch', { entry: normalized });
}

export interface BuildInfo {
  readonly fingerprint: string;
  readonly builtAt: string;
}

export interface BuildResult {
  readonly dir: string;
  readonly bundle: DeployBundle;
  readonly info: BuildInfo;
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function firstExisting(cwd: string, files: readonly string[]): Promise<string | null> {
  for (const f of files) if (await exists(join(cwd, f))) return f;
  return null;
}

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = JSON.parse(await readFile(file, 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The app's slug: `app` in app.json, else package.json `name` without scope. */
export async function appName(cwd: string): Promise<string> {
  const spec = await readJson(join(cwd, 'app.json'));
  const fromSpec = str(spec?.['app']);
  if (fromSpec) return fromSpec;
  const pkg = await readJson(join(cwd, 'package.json'));
  const fromPkg = str(pkg?.['name']);
  if (fromPkg) return fromPkg.replace(/^@[^/]+\//, '');
  throw new BundleError('cli.build.no_app_name');
}

/** The `version` of `dir/package.json` when that file is `@solobrand/core`'s, else null. */
function coreVersionAt(dir: string): string | null {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>;
    return pkg['name'] === '@solobrand/core' ? str(pkg['version']) : null;
  } catch {
    return null;
  }
}

/** `node_modules/@solobrand/core` as Node would find it from `start`, read from disk (exports don't matter). */
function coreVersionFrom(start: string): string | null {
  for (let dir = resolve(start); ; ) {
    const found = coreVersionAt(join(dir, 'node_modules', '@solobrand', 'core'));
    if (found) return found;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The installed @solobrand/core version of the app (the framework the bundle was built with).
 * Read from disk first: a core whose `exports` lacks "./package.json" (0.1.24 and older)
 * cannot be `require`d for it, and the bundle would claim 0.0.0.
 */
export function frameworkVersion(cwd: string): string {
  const own = dirname(fileURLToPath(import.meta.url));
  const fromDisk = coreVersionFrom(cwd) ?? coreVersionFrom(own);
  if (fromDisk) return `@solobrand/core@${fromDisk}`;
  for (const base of [join(cwd, 'package.json'), import.meta.url]) {
    try {
      const pkg = createRequire(base)('@solobrand/core/package.json') as { version?: unknown };
      if (typeof pkg.version === 'string') return `@solobrand/core@${pkg.version}`;
    } catch {
      /* not installed there; fall through */
    }
  }
  return '@solobrand/core@0.0.0';
}

export async function resolveEntry(cwd: string, explicit?: string): Promise<string> {
  const pkg = await readJson(join(cwd, 'package.json'));
  const sb = pkg?.['solobrand'];
  const configured = typeof sb === 'object' && sb !== null ? str((sb as Record<string, unknown>)['main']) : null;
  const tried = explicit ? [explicit] : configured ? [configured] : [...ENTRY_CANDIDATES];
  for (const rel of tried) if (await exists(join(cwd, rel))) return rel;
  throw new BundleError('cli.build.no_entry', { tried: tried.join(', ') });
}

/**
 * `sb build`: Worker modules + frontend assets + migrations SQL → `.solobrand/build/bundle.json`.
 * Limits are checked before anything is written as bundle.json, so a failed build
 * never leaves a deployable bundle behind.
 */
export async function buildApp(options: BuildOptions): Promise<BuildResult> {
  const { cwd } = options;
  const limits = options.limits ?? LIMITS;
  const dir = join(cwd, BUILD_DIR);
  const app = await appName(cwd);
  const entry = await resolveEntry(cwd, options.entry);
  if (options.workerSha256 !== undefined) await checkWorker(cwd, entry, options.workerSha256);
  const fingerprint = await sourceFingerprint(cwd);
  // Read before anything is removed: a bad run_worker_first stops the build with the old one intact.
  let assetsConfig: NonNullable<DeployBundle['assetsConfig']> = { ...DEFAULT_ASSETS_CONFIG, run_worker_first: runWorkerFirst(await readWranglerConfig(cwd)) };

  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, 'modules'), { recursive: true });

  const worker = await bundleWorker(cwd, entry, join(dir, 'modules'), limits, join(cwd, SOURCEMAPS_DIR));

  let assets: DeployBundle['assets'] = null;
  const webDir = join(cwd, 'web');
  if (await exists(join(webDir, 'index.html'))) {
    const outDir = join(dir, 'assets');
    const web = options.web ?? (options.preview === true ? createViteBuilder({ plugins: [previewPlugin(await loadTypeScript(), await realpath(cwd))] }) : viteBuilder);
    await web(webDir, outDir);
    assets = { dir: 'assets', manifest: await buildAssetsManifest(outDir, limits) };
    const page = [...(await readFile(join(outDir, 'index.html'), 'utf8').catch(() => '')).matchAll(/(?:src|href)="(\/[^"?#]+)/g)].map((m) => m[1] ?? '');
    assetsConfig = { ...assetsConfig, run_worker_first: rulesForFiles(assetsConfig.run_worker_first ?? [], assets.manifest, page) };
  }

  let migrations: DeployBundle['migrations'] = [];
  const migrationsFile = await firstExisting(cwd, MIGRATIONS_FILES);
  if (migrationsFile !== null) {
    const mod = await loadMigrationsModule(cwd, migrationsFile, join(cwd, '.solobrand', 'tmp'));
    const list = collectMigrations(mod, migrationsFile);
    migrations = compileMigrations(list, options.createSchema ?? (await resolveSchemaFactory(cwd)));
  }

  const bundle: DeployBundle = {
    framework: frameworkVersion(cwd),
    app,
    main: worker.main,
    modules: worker.modules,
    assets,
    migrations,
    assetsConfig,
  };
  const info: BuildInfo = { fingerprint, builtAt: new Date().toISOString() };
  await writeFile(join(dir, BUILD_INFO), JSON.stringify(info, null, 2) + '\n');
  await writeFile(join(dir, 'bundle.json'), JSON.stringify(bundle, null, 2) + '\n');
  return { dir, bundle, info };
}
