/** The generator's FileSystem port over node:fs, rooted wherever the caller says. */
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { FileSystem } from '@solobrand/generator';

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

/** The port plus `realpath`, so callers can refuse symlinks that leave the app. */
export interface NodeFileSystem extends FileSystem {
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
    async list(dir) {
      const out: string[] = [];
      await walk(dir, dir, out);
      return out.sort();
    },
  };
}
