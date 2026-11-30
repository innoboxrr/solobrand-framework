/**
 * The one codemod runner (P24-68): `sb upgrade` runs every codemod through this, with the
 * guarantees the format promises (RELEASING.md, «Codemod format»):
 *
 *   - the api `{ cwd, dryRun, from, to, version, files(filter?), read(path), write(path, text), log(msg) }`;
 *     paths are relative to the app with "/" separators; node_modules, dist, .git, .wrangler,
 *     .solobrand and coverage are never listed;
 *   - all or nothing: writes are buffered and applied only when the codemod finishes (one that
 *     throws leaves the app untouched);
 *   - inside the app only: every read and write is checked against the app root, symlinks and
 *     junctions included (SEC-019, the generator's own confinement);
 *   - a ledger: what ran is recorded in `.solobrand/codemods.json` (by package, version and
 *     module) and never runs twice, even if the upgrade is retried.
 */
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { confinedPath } from '../support/fs.js';
import { loadHook } from '../support/hooks.js';

export const LEDGER = '.solobrand/codemods.json';
const SKIP = new Set(['node_modules', 'dist', '.git', '.wrangler', '.solobrand', 'coverage']);

export interface CodemodStep {
  readonly package: string;
  readonly version: string;
  readonly module: string;
  readonly dir: string;
}

export interface CodemodApi {
  readonly cwd: string;
  readonly dryRun: boolean;
  readonly from: string | null;
  readonly to: string;
  readonly version: string;
  files(filter?: RegExp | ((path: string) => boolean)): Promise<string[]>;
  read(path: string): Promise<string>;
  write(path: string, text: string): Promise<void>;
  log(message: string): void;
}

export interface CodemodRun {
  readonly ran: readonly string[];
  readonly skipped: readonly string[];
  readonly changed: readonly string[];
}

interface Ledger {
  applied: { id: string; at: string }[];
}

/** The ledger's id of a step: one codemod module of one package version. */
/** A codemod that could not load or threw: which one, and why (the error it raised). */
export class CodemodFailed extends Error {
  constructor(
    readonly step: CodemodStep,
    override readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'CodemodFailed';
  }
}

export const stepId = (s: CodemodStep): string => `${s.package}@${s.version}:${s.module}`;

async function readLedger(cwd: string): Promise<Ledger> {
  try {
    const data = JSON.parse(await readFile(join(cwd, LEDGER), 'utf8')) as Partial<Ledger>;
    return { applied: Array.isArray(data.applied) ? data.applied.filter((a) => typeof a?.id === 'string') : [] };
  } catch {
    return { applied: [] };
  }
}

async function listFiles(cwd: string, dir = ''): Promise<string[]> {
  const out: string[] = [];
  let names: string[];
  try {
    names = await readdir(join(cwd, dir));
  } catch {
    return out;
  }
  for (const name of names) {
    const rel = dir === '' ? name : `${dir}/${name}`;
    const st = await lstat(join(cwd, rel));
    if (st.isSymbolicLink()) continue; // never followed: it could lead out of the app
    if (st.isDirectory()) {
      if (!SKIP.has(name)) out.push(...(await listFiles(cwd, rel)));
    } else if (st.isFile()) out.push(rel);
  }
  return out.sort();
}

/**
 * Run `steps` (already in order) on the app at `cwd`. Stops at the first codemod that throws,
 * after the ones before it were written and recorded: that error is thrown again with its id.
 */
export async function runCodemods(opts: { cwd: string; steps: readonly CodemodStep[]; from: (pkg: string) => string | null; to: string; dryRun?: boolean; log?: (m: string) => void }): Promise<CodemodRun> {
  const { cwd, to } = opts;
  const dryRun = opts.dryRun === true;
  const log = opts.log ?? (() => undefined);
  const ledger = await readLedger(cwd);
  const done = new Set(ledger.applied.map((a) => a.id));
  const ran: string[] = [];
  const skipped: string[] = [];
  const changed = new Set<string>();

  for (const step of opts.steps) {
    const id = stepId(step);
    if (done.has(id)) {
      skipped.push(id);
      continue;
    }
    let fn: unknown;
    try {
      fn = await loadHook(step.dir, step.module);
    } catch (e) {
      throw new CodemodFailed(step, e);
    }
    const pending = new Map<string, string>();
    const api: CodemodApi = {
      cwd,
      dryRun,
      from: opts.from(step.package),
      to,
      version: step.version,
      async files(filter) {
        const all = await listFiles(cwd);
        if (filter === undefined) return all;
        return filter instanceof RegExp ? all.filter((f) => filter.test(f)) : all.filter(filter);
      },
      async read(path) {
        const buffered = pending.get(path);
        if (buffered !== undefined) return buffered;
        return readFile(await confinedPath(cwd, path), 'utf8');
      },
      async write(path, text) {
        if (typeof text !== 'string') throw new Error(`${id}: write(${path}) needs a string`);
        await confinedPath(cwd, path);
        pending.set(path, text);
      },
      log: (m) => log(`  ${m}`),
    };
    try {
      await (fn as (api: CodemodApi) => unknown)(api);
    } catch (e) {
      throw new CodemodFailed(step, e);
    }

    // Only after the transform finished: a codemod that throws leaves the app untouched.
    for (const [path, text] of pending) {
      const target = await confinedPath(cwd, path);
      const before = await readFile(target, 'utf8').catch(() => undefined);
      if (before === text) continue;
      changed.add(path);
      if (!dryRun) {
        await mkdir(dirname(target), { recursive: true });
        await confinedPath(cwd, path); // mkdir may have walked through a folder created meanwhile
        await writeFile(target, text);
      }
    }
    ran.push(id);
    if (!dryRun) {
      ledger.applied.push({ id, at: new Date().toISOString() });
      await mkdir(join(cwd, '.solobrand'), { recursive: true });
      await writeFile(join(cwd, LEDGER), JSON.stringify(ledger, null, 2) + '\n');
    }
  }
  return { ran, skipped, changed: [...changed].sort() };
}
