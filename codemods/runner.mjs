#!/usr/bin/env node
// SoloBrand codemod runner: the "composer update" half that rewrites an app's code when a
// @solobrand/* release changes something the app wrote against.
//
// Format. A package declares its codemods in its package.json:
//
//   "solobrand": { "codemods": { "0.3.0": "./codemods/0.3.0-rename-gate.mjs" } }
//
// The key is the version that INTRODUCES the change: upgrading from anything below 0.3.0 to
// 0.3.0 or above runs it. The file is an ES module (shipped in the package: list it in
// "files") that exports:
//
//   export const description = 'Rename gate() to policy()';   // one line, shown to the user
//   export default async function (api) { ... }                // the transform
//
// `api` is { cwd, dryRun, files(filter?), read(rel), write(rel, text), log(msg) }. Paths are
// relative to the app root with "/" separators; node_modules, dist, .git and .wrangler are
// never listed. A codemod must be idempotent (running it twice changes nothing the second
// time) and must not touch code inside `// @hueco` … `// @fin-hueco` blocks it does not own.
//
// The runner records what it applied in `.solobrand/codemods.json`, so a codemod never runs
// twice on one app even if the upgrade is retried.
//
// CLI: node codemods/runner.mjs --from <version> [--to <version>] [--cwd <app>] [--dry-run]
//      [--package <name>]...   (default: every @solobrand/* installed in the app)
// `sb upgrade` calls runCodemods() from here; this file is the format's reference.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.wrangler', '.solobrand', 'coverage']);
const LEDGER = '.solobrand/codemods.json';

/** Parse "1.2.3" or "1.2.3-beta.1" into comparable parts, or throw. */
export function parseVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v).trim());
  if (!m) throw new Error(`not a semver version: ${v}`);
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ? m[4].split('.') : [] };
}

/** Semver precedence: negative if a < b, 0 if equal, positive if a > b. */
export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k];
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn && +p !== +q) return +p - +q;
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * Which codemods an upgrade from → to must run, in order (by version, then package name).
 * @param {{ name: string, dir: string, codemods: Record<string, string> }[]} packages
 * @param {string} from  the version the app is on now (exclusive)
 * @param {string} to    the version it is moving to (inclusive)
 */
export function planCodemods(packages, from, to) {
  if (compareVersions(from, to) > 0) throw new Error(`cannot downgrade with codemods: ${from} -> ${to}`);
  const plan = [];
  for (const pkg of packages) {
    for (const [version, file] of Object.entries(pkg.codemods ?? {})) {
      if (compareVersions(version, from) > 0 && compareVersions(version, to) <= 0) {
        if (typeof file !== 'string' || !file.startsWith('./') || file.includes('..')) {
          throw new Error(`${pkg.name}: codemod for ${version} must be a "./relative" path inside the package, got ${file}`);
        }
        plan.push({ id: `${pkg.name}@${version}:${file}`, package: pkg.name, version, path: join(pkg.dir, file) });
      }
    }
  }
  return plan.sort((a, b) => compareVersions(a.version, b.version) || a.package.localeCompare(b.package) || a.id.localeCompare(b.id));
}

/** The @solobrand/* packages installed in an app, with their declared codemods. */
export async function installedPackages(cwd, only = []) {
  const scope = join(cwd, 'node_modules', '@solobrand');
  let names = [];
  try {
    names = (await readdir(scope, { withFileTypes: true })).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name);
  } catch {
    return [];
  }
  const out = [];
  for (const n of names.sort()) {
    const dir = join(scope, n);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    if (only.length > 0 && !only.includes(manifest.name)) continue;
    out.push({ name: manifest.name, version: manifest.version, dir, codemods: manifest.solobrand?.codemods ?? {} });
  }
  return out;
}

async function listFiles(cwd, dir = '') {
  const out = [];
  const entries = await readdir(join(cwd, dir), { withFileTypes: true });
  for (const e of entries) {
    const r = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...(await listFiles(cwd, r)));
    } else if (e.isFile()) out.push(r);
  }
  return out.sort();
}

function safeJoin(cwd, rel) {
  const p = resolve(cwd, rel);
  const root = resolve(cwd);
  if (p !== root && !p.startsWith(root + sep)) throw new Error(`codemod tried to reach outside the app: ${rel}`);
  return p;
}

async function readLedger(cwd) {
  try {
    const data = JSON.parse(await readFile(join(cwd, LEDGER), 'utf8'));
    return Array.isArray(data.applied) ? data : { applied: [] };
  } catch {
    return { applied: [] };
  }
}

/**
 * Run the codemods for an upgrade. Returns what ran, what was already applied, and which
 * files changed. With dryRun nothing is written (not even the ledger).
 * @param {{ cwd: string, from: string, to: string, dryRun?: boolean, packages?: { name: string, dir: string, codemods: Record<string,string> }[], only?: string[], log?: (m: string) => void }} opts
 */
export async function runCodemods(opts) {
  const cwd = resolve(opts.cwd);
  const log = opts.log ?? ((m) => console.log(m));
  const dryRun = opts.dryRun === true;
  const packages = opts.packages ?? (await installedPackages(cwd, opts.only ?? []));
  const plan = planCodemods(packages, opts.from, opts.to);
  const ledger = await readLedger(cwd);
  const done = new Set(ledger.applied.map((a) => a.id));
  const result = { ran: [], skipped: [], changed: new Set() };

  for (const step of plan) {
    if (done.has(step.id)) {
      result.skipped.push(step.id);
      continue;
    }
    const mod = await import(pathToFileURL(step.path).href);
    if (typeof mod.default !== 'function') throw new Error(`${step.id}: the module must export a default function`);
    log(`codemod ${step.package}@${step.version}: ${mod.description ?? step.path}`);
    const pending = new Map();
    const api = {
      cwd,
      dryRun,
      files: async (filter) => {
        const all = await listFiles(cwd);
        if (!filter) return all;
        if (filter instanceof RegExp) return all.filter((f) => filter.test(f));
        return all.filter(filter);
      },
      read: async (rel) => (pending.has(rel) ? pending.get(rel) : readFile(safeJoin(cwd, rel), 'utf8')),
      write: async (rel, text) => {
        safeJoin(cwd, rel);
        if (typeof text !== 'string') throw new Error(`${step.id}: write(${rel}) needs a string`);
        pending.set(rel, text);
      },
      log: (m) => log(`  ${m}`),
    };
    await mod.default(api);
    // Write only after the transform finished: a codemod that throws leaves the app untouched.
    for (const [rel, text] of pending) {
      let before;
      try {
        before = await readFile(safeJoin(cwd, rel), 'utf8');
      } catch {
        before = undefined;
      }
      if (before === text) continue;
      result.changed.add(rel);
      if (!dryRun) {
        const p = safeJoin(cwd, rel);
        await mkdir(dirname(p), { recursive: true });
        await writeFile(p, text);
      }
      log(`  ${dryRun ? 'would change' : 'changed'} ${rel}`);
    }
    result.ran.push(step.id);
    ledger.applied.push({ id: step.id, at: new Date().toISOString() });
    if (!dryRun) {
      await mkdir(join(cwd, '.solobrand'), { recursive: true });
      await writeFile(join(cwd, LEDGER), JSON.stringify(ledger, null, 2) + '\n');
    }
  }
  return { ran: result.ran, skipped: result.skipped, changed: [...result.changed].sort() };
}

async function main() {
  const argv = process.argv.slice(2);
  const get = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const only = argv.flatMap((a, i) => (a === '--package' ? [argv[i + 1]] : []));
  const cwd = get('--cwd') ?? process.cwd();
  const from = get('--from');
  if (!from) {
    console.error('usage: node codemods/runner.mjs --from <version> [--to <version>] [--cwd <app>] [--dry-run] [--package <name>]...');
    process.exit(2);
  }
  let to = get('--to');
  if (!to) {
    const pkgs = await installedPackages(cwd, only);
    const versions = pkgs.map((p) => p.version).sort(compareVersions);
    to = versions[versions.length - 1];
    if (!to) {
      console.error('no @solobrand/* packages installed here; pass --to or --cwd');
      process.exit(2);
    }
  }
  const r = await runCodemods({ cwd, from, to, dryRun: argv.includes('--dry-run'), only });
  console.log(`\n${r.ran.length} codemod(s) ran, ${r.skipped.length} already applied, ${r.changed.length} file(s) ${argv.includes('--dry-run') ? 'would change' : 'changed'}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
