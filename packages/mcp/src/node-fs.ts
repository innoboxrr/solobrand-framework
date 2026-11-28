/** The generator's FileSystem port over node:fs, rooted wherever the caller says. */
import { lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { ConfinedFileSystem } from '@solobrand/generator';

/** Directories `list` never descends into. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', '.git', 'dist', '.wrangler']);

function isMissing(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

async function walk(dir: string, base: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (isMissing(e)) return;
    throw e;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) await walk(full, base, out);
    } else if (entry.isFile()) {
      out.push(relative(base, full).split(sep).join('/'));
    }
  }
}

/** A write that would leave the app root through a symlink or junction (SEC-019). */
export class OutsideRootError extends Error {
  constructor(readonly path: string) {
    super(`refusing to write ${path}: a symlink or junction on the way leads outside the app`);
    this.name = 'OutsideRootError';
  }
}

const BACKSLASH = String.fromCharCode(92);
const NUL = String.fromCharCode(0);

function inside(root: string, abs: string): boolean {
  const rel = relative(root, abs);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

/**
 * SEC-019: the native path of `root/path`, after an lstat of every segment that
 * already exists. A symlink or junction (the file or a folder on the way) is
 * followed only when its real path stays under the root's real path; a
 * dangling one is refused (writing through it would create its target).
 */
export async function confinedPath(root: string, path: string): Promise<string> {
  const realRoot = await realpath(root);
  const refuse = (): never => {
    throw new OutsideRootError(path);
  };
  const segs = path.split('/');
  if (segs.some((seg) => seg === '' || seg === '.' || seg === '..' || seg.includes(BACKSLASH) || seg.includes(NUL))) refuse();
  let cur = root;
  for (const seg of segs) {
    cur = join(cur, seg);
    let link: boolean;
    try {
      link = (await lstat(cur)).isSymbolicLink();
    } catch (e) {
      if (isMissing(e)) break;
      throw e;
    }
    if (!link) continue;
    let real: string;
    try {
      real = await realpath(cur);
    } catch {
      return refuse();
    }
    if (!inside(realRoot, real)) refuse();
  }
  return join(root, path);
}

/** The port plus `realpath`, so callers can refuse symlinks that leave the app. */
export interface NodeFileSystem extends ConfinedFileSystem {
  /** The canonical path (symlinks resolved); `null` when it does not exist. */
  realpath(path: string): Promise<string | null>;
}

export function nodeFileSystem(): NodeFileSystem {
  return {
    async realpath(path) {
      try {
        return await realpath(path);
      } catch (e) {
        if (isMissing(e)) return null;
        throw e;
      }
    },
    async read(path) {
      try {
        return await readFile(path, 'utf8');
      } catch (e) {
        if (isMissing(e)) return null;
        throw e;
      }
    },
    async write(path, contents) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents, 'utf8');
    },
    async assertInside(root, path) {
      await confinedPath(root, path);
    },
    async writeInside(root, path, contents) {
      await mkdir(root, { recursive: true });
      const target = await confinedPath(root, path);
      await mkdir(dirname(target), { recursive: true });
      await confinedPath(root, path);
      await writeFile(target, contents, 'utf8');
    },
    async list(dir) {
      const out: string[] = [];
      await walk(dir, dir, out);
      return out.sort();
    },
  };
}
