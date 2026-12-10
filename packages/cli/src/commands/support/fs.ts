/** The generator's FileSystem port on top of node:fs (absolute or cwd-relative POSIX paths). */
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import type { ConfinedFileSystem } from '@solobrand/generator';

/** Folders never walked: dependencies, VCS, tool state and build output. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', '.git', '.wrangler', 'dist', 'coverage']);

/** A write that would leave the app root through a symlink or junction (SEC-019). */
export class OutsideRootError extends Error {
  constructor(readonly path: string) {
    super(`refusing to write ${path}: a symlink or junction on the way leads outside the app`);
    this.name = 'OutsideRootError';
  }
}

function code(e: unknown): unknown {
  return (e as { code?: unknown } | null)?.code;
}

const BACKSLASH = String.fromCharCode(92);
const NUL = String.fromCharCode(0);

function inside(root: string, abs: string): boolean {
  const rel = relative(root, abs);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`));
}

/**
 * SEC-019: the native path of `root/path`, after checking every segment that
 * already exists with lstat. A symlink or junction (the file itself or a folder
 * on the way) is followed only when its real path stays under the app root's
 * real path; a dangling one is refused too (writing would create its target).
 * Segments that do not exist yet are created by `mkdir`, inside the root.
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
      if (code(e) === 'ENOENT' || code(e) === 'ENOTDIR') break;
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

export function nodeFileSystem(): ConfinedFileSystem {
  return {
    async assertInside(root, path) {
      await confinedPath(root, path);
    },
    async writeInside(root, path, contents) {
      await mkdir(root, { recursive: true });
      const target = await confinedPath(root, path);
      await mkdir(dirname(target), { recursive: true });
      // mkdir may have walked through a folder created meanwhile: check the result once more.
      await confinedPath(root, path);
      await writeFile(target, contents);
    },
    async read(path) {
      try {
        return await readFile(path, 'utf8');
      } catch {
        return null;
      }
    },
    async write(path, contents) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents);
    },
    async remove(path) {
      await rm(path, { force: true });
    },
    async list(dir) {
      const out: string[] = [];
      async function walk(d: string): Promise<void> {
        let names: string[];
        try {
          names = await readdir(d);
        } catch {
          return;
        }
        for (const name of names) {
          const p = join(d, name);
          const st = await lstat(p);
          // Symlinks are not followed: a link must never let a check wander outside the app.
          if (st.isSymbolicLink()) continue;
          if (st.isDirectory()) {
            if (!SKIPPED_DIRS.has(name)) await walk(p);
          } else {
            out.push(relative(dir, p).split(sep).join('/'));
          }
        }
      }
      await walk(dir);
      return out.sort();
    },
  };
}

/** The app root as the generator wants it: POSIX. */
export function posixRoot(cwd: string): string {
  return cwd.split(sep).join('/');
}
