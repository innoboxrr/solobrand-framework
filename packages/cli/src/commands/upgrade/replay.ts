/**
 * The replay of `sb upgrade` (0.2.10, P26-22): what the upgrade from `from` to `to` turns an app
 * into, computed from the app's files alone, with no network and no install. SoloBrand's push
 * guard runs it with the framework it has installed (its "bench") on the files of the app's last
 * TRUSTED commit and compares the result, byte for byte, with what was pushed: a protected file
 * (package.json, the action baseline, the manifest…) is accepted only when it is exactly what
 * the upgrade writes.
 *
 * It does what `sb upgrade` does, in that order, in a temporary folder:
 *   1. package.json: every declared `@solobrand/*` pinned to `to` (`npm install --save-exact`
 *      writes exactly that); nothing else of it is touched;
 *   2. the codemods of `@solobrand/cli` between `from` and `to`, skipping those the app's
 *      ledger already lists (the same runner, so the same buffered, confined writes);
 *   3. app.json's `framework` range moved to `^to` when its floor is older;
 *   4. `sb generate` (or `--plugins` for an app with no model) by THIS cli.
 *
 * Deterministic: the same files and versions give the same result. Only `to` equal to this cli's
 * own version can be replayed (the generator stamps its version on what it writes). The ledger
 * (`.solobrand/codemods.json`) carries the time each step ran: it is left out of `files`, and the
 * step ids it gained are returned in `ledger` instead.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareVersions, parseVersion } from '../support/semver.js';
import { LEDGER, runCodemods } from './codemods.js';
import { bumpAppJsonFramework, codemodsOf } from './index.js';

export interface ReplayInput {
  /** The app's files (repository-relative POSIX paths → text). node_modules and builds are ignored. */
  readonly files: Readonly<Record<string, string>>;
  /** The framework version the app is on (its `@solobrand/core` pin). */
  readonly from: string;
  /** The version to upgrade to: this cli's own version. */
  readonly to: string;
}

export interface ReplayResult {
  /** Every file the upgrade changes, created or removes (null), except the ledger. */
  readonly files: Readonly<Record<string, string | null>>;
  /** The codemod steps the upgrade ran (ledger ids), in order. */
  readonly ledger: readonly string[];
  /** What the codemods and the generation said (for the person, not for the comparison). */
  readonly logs: readonly string[];
}

const CLI_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** At most this many files and bytes are replayed (SB·6): a repository past them is refused, untouched. */
export const MAX_REPLAY_FILES = 5_000;
export const MAX_REPLAY_BYTES = 64 * 1024 * 1024;
/** The whole replay (codemods and generation) runs in a child process killed past this (SB·6). */
export const REPLAY_TIMEOUT_MS = 180_000;

/**
 * What the replay's processes see of the environment (SB·6): no variable of the host that runs it
 * (SoloBrand's server keeps secrets there), only what node needs to start.
 */
function minimalEnv(home: string): NodeJS.ProcessEnv {
  return { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: home, NODE_ENV: 'production' };
}
const SKIP = /^(?:node_modules|\.git|dist|coverage|\.wrangler|\.solobrand\/build|\.solobrand\/sourcemaps)(?:\/|$)/;

async function cliPackage(): Promise<{ version: string; json: Record<string, unknown> }> {
  const json = JSON.parse(await readFile(join(CLI_ROOT, 'package.json'), 'utf8')) as Record<string, unknown>;
  return { version: String(json['version']), json };
}

/** package.json with every declared @solobrand/* (not a local one) pinned to `to`, the rest of the text untouched. */
export function pinFramework(text: string, to: string): string {
  // A local package (`file:`, `link:`, `workspace:`) is the app's own: sb upgrade never moves it.
  return text.replace(/("@solobrand\/[a-z0-9-]+"\s*:\s*")([^"]*)(")/g, (m, a: string, v: string, b: string) => (/^(?:file|link|workspace):/.test(v) ? m : `${a}${to}${b}`));
}

async function listAll(root: string, dir = ''): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
    if (SKIP.test(rel)) continue;
    if (entry.isDirectory()) out.push(...(await listAll(root, rel)));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

function ledgerIds(text: string | undefined): string[] {
  if (text === undefined) return [];
  try {
    const parsed = JSON.parse(text) as { applied?: { id?: unknown }[] };
    return (parsed.applied ?? []).flatMap((a) => (typeof a.id === 'string' ? [a.id] : []));
  } catch {
    return [];
  }
}

/**
 * The replay, in a child process with no variable of this one and a time limit: a codemod or a
 * generation that hangs, or that would read the host's secrets, cannot. Throws when the input is
 * past the limits, the child fails or the time runs out.
 */
export async function replayUpgrade(input: ReplayInput): Promise<ReplayResult> {
  const paths = Object.keys(input.files);
  const bytes = Object.values(input.files).reduce((n, text) => n + Buffer.byteLength(text, 'utf8'), 0);
  if (paths.length > MAX_REPLAY_FILES || bytes > MAX_REPLAY_BYTES) throw new Error(`replay: too large to replay (${paths.length} files, ${bytes} bytes; at most ${MAX_REPLAY_FILES} and ${MAX_REPLAY_BYTES})`);
  const home = mkdtempSync(join(tmpdir(), 'sb-replay-home-'));
  try {
    const r = spawnSync(process.execPath, [join(CLI_ROOT, 'dist', 'commands', 'upgrade', 'replay-child.js')], {
      input: JSON.stringify(input),
      encoding: 'utf8',
      env: minimalEnv(home),
      cwd: home,
      timeout: REPLAY_TIMEOUT_MS,
      maxBuffer: 4 * MAX_REPLAY_BYTES,
    });
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') throw new Error(`replay: took more than ${REPLAY_TIMEOUT_MS / 1000} s`);
    if (r.status !== 0) throw new Error(`replay: ${(r.stderr || r.error?.message || 'failed').trim().split('\n').slice(-3).join(' ')}`);
    return JSON.parse(r.stdout) as ReplayResult;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** The replay itself, in this process: what `replay-child` runs. Use `replayUpgrade`. */
export async function replayInProcess(input: ReplayInput): Promise<ReplayResult> {
  const cli = await cliPackage();
  if (parseVersion(input.from) === null || parseVersion(input.to) === null) throw new Error('replay: from and to are versions (x.y.z)');
  if (input.to !== cli.version) throw new Error(`replay: this cli is ${cli.version}; it replays an upgrade to ${cli.version} only, not ${input.to}`);
  if (compareVersions(input.from, input.to) >= 0) throw new Error(`replay: ${input.from} → ${input.to} is no upgrade`);
  const dir = mkdtempSync(join(tmpdir(), 'sb-replay-'));
  const logs: string[] = [];
  try {
    for (const [path, text] of Object.entries(input.files)) {
      if (SKIP.test(path) || path.split('/').some((s) => s === '..' || s === '') || path.startsWith('/')) continue;
      const target = join(dir, ...path.split('/'));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, text);
    }
    // 1. The pins, as `npm install <pkg>@<to> --save-exact` leaves them.
    const pkgPath = join(dir, 'package.json');
    const pkg = input.files['package.json'];
    if (pkg !== undefined) await writeFile(pkgPath, pinFramework(pkg, input.to));
    // 2. The codemods of the jump, by the same runner (the ledger skips what already ran).
    const before = ledgerIds(input.files[LEDGER]);
    const steps = codemodsOf('@solobrand/cli', CLI_ROOT, cli.json, input.from, input.to);
    await runCodemods({ cwd: dir, steps, from: () => input.from, to: input.to, log: (m) => logs.push(m) });
    // 3. app.json's framework range.
    await bumpAppJsonFramework(dir, input.to);
    // 4. The generation, by this cli (what `sb upgrade` hands to the new sb).
    const files0 = await listAll(dir);
    const hasSpec = files0.includes('app.json');
    if (hasSpec) {
      const generate = (args: string[]) => spawnSync(process.execPath, [join(CLI_ROOT, 'dist', 'bin.js'), ...args], { cwd: dir, encoding: 'utf8', timeout: 120_000, env: minimalEnv(dir) });
      let g = generate(['generate']);
      // An app with no model yet: only its plugin composition (as `sb upgrade` does).
      if (g.status !== 0 && /no_models|no model/i.test(`${g.stdout}${g.stderr}`) && files0.includes('.solobrand/manifest.json')) g = generate(['generate', '--plugins']);
      logs.push(...`${g.stdout}`.split('\n').filter((l) => l.trim() !== ''));
      if (g.status !== 0) throw new Error(`replay: sb generate failed: ${`${g.stderr || g.stdout}`.trim().split('\n').slice(-3).join(' ')}`);
    }
    // What changed, created or went away; the ledger apart (it carries times).
    const after = await listAll(dir);
    const changed: Record<string, string | null> = {};
    for (const path of after) {
      if (path === LEDGER) continue;
      const text = await readFile(join(dir, ...path.split('/')), 'utf8');
      if (input.files[path] !== text) changed[path] = text;
    }
    for (const path of Object.keys(input.files)) if (!SKIP.test(path) && path !== LEDGER && !after.includes(path)) changed[path] = null;
    const now = ledgerIds(await readFile(join(dir, ...LEDGER.split('/')), 'utf8').catch(() => undefined));
    const ledger = now.filter((id) => !before.includes(id));
    return { files: Object.fromEntries(Object.entries(changed).sort(([a], [b]) => (a < b ? -1 : 1))), ledger, logs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
