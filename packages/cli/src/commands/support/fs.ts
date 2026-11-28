/** The generator's FileSystem port on top of node:fs (absolute or cwd-relative POSIX paths). */
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { FileSystem } from '@solobrand/generator';

/** Folders never walked: dependencies, VCS, tool state and build output. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', '.git', '.wrangler', 'dist', 'coverage']);

export function nodeFileSystem(): FileSystem {
  return {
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
