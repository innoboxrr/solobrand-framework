/**
 * FileSystem helpers. Paths are POSIX. `list(dir)` returns the files under
 * `dir`, recursively; entries may be relative to `dir` or already prefixed
 * with it (both are accepted, see `listFiles`).
 */
import type { FileSystem } from '../contracts.js';

/** Joins POSIX path segments; `''` and `'.'` roots vanish. */
export function joinPath(...parts: readonly string[]): string {
  const segs: string[] = [];
  for (const part of parts) {
    for (const s of part.split('/')) {
      if (s === '' || s === '.') continue;
      if (s === '..') segs.pop();
      else segs.push(s);
    }
  }
  const first = parts[0] ?? '';
  // AUD-45: `//server/share/…`, `//wsl$/…` and `//?/C:/…` (a UNC root seen as POSIX) keep both
  // slashes; with one, Windows reads `/server/share` as a folder of the current drive.
  const unc = /^\/\/[^/]/.test(first);
  return (unc ? '//' : first.startsWith('/') ? '/' : '') + segs.join('/');
}

/**
 * A FileSystem that can confine a write to the app root (SEC-019): `writeInside`
 * refuses (throws) when an existing segment of `root/path` — the file itself or
 * any directory on the way — is a symlink or junction that leads outside `root`.
 * The Node file systems of the CLI and the MCP implement it; the engine uses it
 * for every write when it is there.
 */
export interface ConfinedFileSystem extends FileSystem {
  writeInside(root: string, path: string, contents: string): Promise<void>;
  /** The same check, writing nothing: lets the engine refuse before it writes the first file. */
  assertInside(root: string, path: string): Promise<void>;
}

export function isConfined(fs: FileSystem): fs is ConfinedFileSystem {
  return typeof (fs as Partial<ConfinedFileSystem>).writeInside === 'function';
}

/** Writes `rel` under `root`, confined when the file system can tell where a symlink leads. */
export function writeUnder(fs: FileSystem, root: string, rel: string, contents: string): Promise<void> {
  return isConfined(fs) ? fs.writeInside(root, rel, contents) : fs.write(joinPath(root, rel), contents);
}

/** Rejects paths that escape the app root: a piece must never write `../x` or `/etc/x`. */
export function isSafeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || path.includes('\0')) return false;
  return path.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

/** Files under `dir` (relative to the app root `root`), as root-relative paths, sorted. */
export async function listFiles(fs: FileSystem, root: string, dir: string): Promise<string[]> {
  const full = joinPath(root, dir);
  const entries = await fs.list(full);
  const out = new Set<string>();
  for (const e of entries) {
    const abs = full !== '' && (e === full || e.startsWith(`${full}/`)) ? e : joinPath(full, e);
    const rel = root === '' || root === '.' ? abs : abs.startsWith(`${joinPath(root)}/`) ? abs.slice(joinPath(root).length + 1) : abs;
    out.add(rel);
  }
  return [...out].sort();
}

/** An in-memory FileSystem (tests, dry runs, the MCP). `list` returns paths relative to `dir`. */
export class MemoryFileSystem implements FileSystem {
  readonly files = new Map<string, string>();

  constructor(initial: Readonly<Record<string, string>> = {}) {
    for (const [p, c] of Object.entries(initial)) this.files.set(joinPath(p), c);
  }

  read(path: string): Promise<string | null> {
    return Promise.resolve(this.files.get(joinPath(path)) ?? null);
  }

  write(path: string, contents: string): Promise<void> {
    this.files.set(joinPath(path), contents);
    return Promise.resolve();
  }

  list(dir: string): Promise<string[]> {
    const prefix = joinPath(dir);
    const out: string[] = [];
    for (const p of this.files.keys()) {
      if (prefix === '') out.push(p);
      else if (p.startsWith(`${prefix}/`)) out.push(p.slice(prefix.length + 1));
    }
    return Promise.resolve(out.sort());
  }

  delete(path: string): void {
    this.files.delete(joinPath(path));
  }

  remove(path: string): Promise<void> {
    this.files.delete(joinPath(path));
    return Promise.resolve();
  }

  /** A sorted snapshot, for byte-for-byte comparisons in tests. */
  snapshot(): Record<string, string> {
    return Object.fromEntries([...this.files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  }
}

export function memoryFileSystem(initial: Readonly<Record<string, string>> = {}): MemoryFileSystem {
  return new MemoryFileSystem(initial);
}
