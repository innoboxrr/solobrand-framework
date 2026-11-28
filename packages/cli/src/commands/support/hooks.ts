/**
 * A package's own scripts declared in its package.json `solobrand` block:
 *   "solobrand": { "install": "./dist/install.js", "codemods": [{ "version": "0.2.0", "module": "./dist/codemods/0.2.0.js" }] }
 * Each module exports a default (or named `run`) function. A path must stay
 * inside the package: `../` or an absolute path is refused, never imported.
 */
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export type HookFn = (ctx: Readonly<Record<string, unknown>>) => unknown;

export class HookError extends Error {
  constructor(
    readonly reason: 'unsafe_path' | 'not_found' | 'no_function',
    readonly path: string,
  ) {
    super(`${reason}: ${path}`);
    this.name = 'HookError';
  }
}

/** The absolute path of a hook module, or a HookError when it leaves the package. */
export async function hookPath(packageDir: string, path: string): Promise<string> {
  if (isAbsolute(path) || path.includes('\0')) throw new HookError('unsafe_path', path);
  const full = resolve(packageDir, path);
  let real: string;
  let base: string;
  try {
    real = await realpath(full);
    base = await realpath(packageDir);
  } catch {
    throw new HookError('not_found', path);
  }
  const rel = relative(base, real);
  if (rel === '' || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) throw new HookError('unsafe_path', path);
  return real;
}

export async function loadHook(packageDir: string, path: string): Promise<HookFn> {
  const file = await hookPath(packageDir, path);
  const mod = (await import(pathToFileURL(file).href)) as { default?: unknown; run?: unknown };
  const fn = typeof mod.default === 'function' ? mod.default : mod.run;
  if (typeof fn !== 'function') throw new HookError('no_function', path);
  return fn as HookFn;
}
