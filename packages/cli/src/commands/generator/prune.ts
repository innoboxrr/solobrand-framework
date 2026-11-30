/**
 * P24-67: the files `sb generate` no longer produces (a model taken out of app.json) are deleted
 * only after the person says yes — `--prune`, or «y» to the question in an interactive terminal —
 * and each one is copied first to `.solobrand/orphans/<when>/<its path>`. Every path is checked
 * to stay inside the app (SEC-019: no symlink or junction out of it), the copy and the deletion
 * alike. The generator already kept the code of their huecos as orphans; this removes the rest.
 */
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { confinedPath } from '../support/fs.js';

export interface PruneResult {
  readonly pruned: readonly string[];
  /** Where the copies went (relative to the app), or null when nothing was deleted. */
  readonly backup: string | null;
}

/** Where a pruning run keeps its copies: one folder per run, named by its time. */
export function backupDir(now: Date): string {
  return `.solobrand/orphans/${now.toISOString().replace(/[:.]/g, '-')}`;
}

export async function pruneObsolete(root: string, paths: readonly string[], now: Date = new Date()): Promise<PruneResult> {
  const dir = backupDir(now);
  const pruned: string[] = [];
  for (const path of paths) {
    const source = await confinedPath(root, path);
    let contents: Buffer;
    try {
      contents = await readFile(source);
    } catch {
      continue; // Already gone.
    }
    const target = await confinedPath(root, `${dir}/${path}`);
    await mkdir(dirname(target), { recursive: true });
    // mkdir may have walked through a folder created meanwhile: check once more before writing.
    await confinedPath(root, `${dir}/${path}`);
    await writeFile(target, contents);
    await unlink(source);
    pruned.push(path);
  }
  return { pruned, backup: pruned.length > 0 ? dir : null };
}

/** The question in an interactive terminal; null when there is none (CI, a pipe): then only `--prune` deletes. */
export function terminalConfirm(): ((question: string) => Promise<boolean>) | null {
  if (process.stdin.isTTY !== true || process.stdout.isTTY !== true) return null;
  return async (question) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question(`${question} `)).trim().toLowerCase();
      return answer === 'y' || answer === 'yes' || answer === 's' || answer === 'si' || answer === 'sí';
    } finally {
      rl.close();
    }
  };
}

/**
 * The files left after a «no»: the generator's manifest stops listing them once it is rewritten,
 * so they are kept in `.solobrand/obsolete.json` for a later `--prune` (which empties it).
 */
export const PENDING_PATH = '.solobrand/obsolete.json';

export async function readPending(root: string): Promise<string[]> {
  try {
    const v: unknown = JSON.parse(await readFile(await confinedPath(root, PENDING_PATH), 'utf8'));
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export async function writePending(root: string, paths: readonly string[]): Promise<void> {
  const target = await confinedPath(root, PENDING_PATH);
  if (paths.length === 0) {
    await unlink(target).catch(() => undefined);
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, JSON.stringify([...new Set(paths)].sort(), null, 2) + '\n');
}
