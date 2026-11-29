import { build, type Message } from 'esbuild';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { LIMITS, type Limits } from './limits.js';
import { BundleError } from './messages.js';

export interface WorkerModule {
  readonly name: string;
  readonly path: string;
  readonly type: 'esm' | 'wasm' | 'text' | 'data';
}

export interface WorkerBuildResult {
  readonly main: string;
  readonly modules: WorkerModule[];
  readonly bytes: number;
}

function describe(messages: readonly Message[]): string {
  return messages.map((m) => (m.location ? `${m.location.file}:${m.location.line}: ${m.text}` : m.text)).join('; ');
}

function moduleType(file: string): WorkerModule['type'] | null {
  if (file.endsWith('.js') || file.endsWith('.mjs')) return 'esm';
  if (file.endsWith('.wasm')) return 'wasm';
  if (file.endsWith('.txt') || file.endsWith('.html')) return 'text';
  if (file.endsWith('.bin')) return 'data';
  return null; // source maps and the metafile do not ship as modules
}

/**
 * Bundles the Worker with esbuild for workerd: ESM, platform neutral, conditions
 * `workerd`/`worker`, es2022, minified, with source maps, into `outDir`. The `.map` files are moved
 * to `mapsDir` (default: dropped): every file in `outDir` is a declared module, because the
 * platform refuses a bundle carrying files it was not told about (FRAMEWORK-ISSUES #15).
 */
export async function bundleWorker(cwd: string, entry: string, outDir: string, limits: Limits = LIMITS, mapsDir?: string): Promise<WorkerBuildResult> {
  try {
    await build({
      absWorkingDir: cwd,
      entryPoints: { index: entry },
      outdir: outDir,
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'neutral',
      conditions: ['workerd', 'worker', 'browser'],
      mainFields: ['module', 'main'],
      target: 'es2022',
      minify: true,
      sourcemap: 'external',
      outExtension: { '.js': '.js' },
      external: ['cloudflare:*', 'node:*'],
      loader: { '.wasm': 'copy', '.txt': 'text', '.html': 'text' },
      logLevel: 'silent',
      legalComments: 'none',
      define: { 'process.env.NODE_ENV': '"production"' },
    });
  } catch (e) {
    const errors = (e as { errors?: Message[] }).errors;
    throw new BundleError('cli.build.worker_failed', { detail: errors ? describe(errors) : String(e) });
  }

  if (mapsDir !== undefined) {
    await rm(mapsDir, { recursive: true, force: true });
    await mkdir(mapsDir, { recursive: true });
  }
  for (const file of await readdir(outDir)) {
    if (!file.endsWith('.map')) continue;
    if (mapsDir !== undefined) await rename(join(outDir, file), join(mapsDir, file));
    else await rm(join(outDir, file));
  }

  const files = (await readdir(outDir)).sort();
  const modules: WorkerModule[] = [];
  let bytes = 0;
  for (const file of files) {
    const type = moduleType(file);
    if (type === null) continue;
    const { size } = await stat(join(outDir, file));
    bytes += size;
    modules.push({ name: file, path: `modules/${file}`, type });
  }
  if (bytes > limits.maxCodeBytes) throw new BundleError('cli.build.code_too_large', { size: bytes, max: limits.maxCodeBytes });
  // main first, as the Workers upload expects the entry module to be named
  modules.sort((a, b) => (a.name === 'index.js' ? -1 : b.name === 'index.js' ? 1 : a.name.localeCompare(b.name)));
  return { main: 'index.js', modules, bytes };
}
