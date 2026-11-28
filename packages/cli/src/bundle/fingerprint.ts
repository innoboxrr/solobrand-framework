import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** Directories that are output, caches or VCS: never part of the source fingerprint. */
const IGNORED = new Set(['node_modules', '.solobrand', '.git', 'dist', '.wrangler', 'coverage', '.turbo']);

/**
 * sha256 over every source file of the app (path + bytes, sorted). `sb build`
 * stores it; `sb deploy` recomputes it and refuses a stale build.
 */
export async function sourceFingerprint(cwd: string): Promise<string> {
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (IGNORED.has(entry.name)) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  await walk(cwd);
  const rels = files.map((f) => ({ f, rel: relative(cwd, f).split(sep).join('/') })).sort((a, b) => (a.rel < b.rel ? -1 : 1));
  const hash = createHash('sha256');
  for (const { f, rel } of rels) {
    const bytes = await readFile(f);
    hash.update(`${rel}\u0000${bytes.byteLength}\u0000`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}
