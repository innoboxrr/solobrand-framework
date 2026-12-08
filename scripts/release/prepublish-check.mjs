#!/usr/bin/env node
// Pre-publish gate. Refuses to publish a package that is not finished:
//   - its dist/ is missing or still calls notImplemented(  (an F0 stub left in place)
//   - its README.md lacks a "## Status" section
//   - its manifest would publish something broken (main/types not in dist, no repository
//     for provenance, internal deps not on the lockstep version)
// and refuses the whole release if the @solobrand/* packages are not on one version.
//
// Usage: node scripts/release/prepublish-check.mjs [--root <dir>] [--only <name>]... [--json]
// Exit 0 = all clear, 1 = at least one problem (each printed), 2 = usage error.
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exists, listPackages, publishable, rel, walk } from './lib.mjs';

const CODE_EXT = /\.(m|c)?js$/;
// A call to the stub. The stub's own definition (`function notImplemented(`) is allowed:
// @solobrand/core ships it on purpose.
const STUB_CALL = /(?<!function\s+)\bnotImplemented\s*\(/g;
const STATUS_HEADING = /^#{2,3}\s+Status\b.*$/m;

/** Lines of `source` (1-based) that call notImplemented(. */
export function findStubCalls(source) {
  const lines = [];
  const text = source.split(/\r?\n/);
  for (let i = 0; i < text.length; i++) {
    STUB_CALL.lastIndex = 0;
    if (STUB_CALL.test(text[i])) lines.push(i + 1);
  }
  return lines;
}

/** True when the README has a "## Status" (or ###) heading followed by some content. */
export function hasStatusSection(readme) {
  const m = STATUS_HEADING.exec(readme);
  if (!m) return false;
  const after = readme.slice(m.index + m[0].length);
  const next = after.search(/^#{1,3}\s/m);
  const body = (next === -1 ? after : after.slice(0, next)).trim();
  return body.length > 0;
}

/**
 * Check one package. Returns a list of human-readable problems (empty = ok).
 * @param {import('./lib.mjs').Pkg} pkg
 * @param {{ root: string, version?: string, workspace: Set<string> }} ctx
 */
export async function checkPackage(pkg, ctx) {
  const problems = [];
  const where = rel(ctx.root, pkg.dir);
  const m = pkg.manifest;

  // dist
  const dist = join(pkg.dir, 'dist');
  const files = await walk(dist);
  if (files.length === 0) {
    problems.push(`${where}: dist/ is missing or empty (run npm run build first)`);
  }
  for (const f of files) {
    if (!CODE_EXT.test(f)) continue;
    const lines = findStubCalls(await readFile(f, 'utf8'));
    if (lines.length > 0) {
      problems.push(`${rel(ctx.root, f)}: still calls notImplemented( at line ${lines.join(', ')}`);
    }
  }

  // README Status
  const readmePath = join(pkg.dir, 'README.md');
  if (!(await exists(readmePath))) {
    problems.push(`${where}: README.md is missing`);
  } else if (!hasStatusSection(await readFile(readmePath, 'utf8'))) {
    problems.push(`${where}/README.md: no "## Status" section with content (implemented / tested / left)`);
  }

  // manifest
  if (!m.license) problems.push(`${where}/package.json: no "license"`);
  const repoUrl = typeof m.repository === 'string' ? m.repository : m.repository?.url;
  if (!repoUrl) problems.push(`${where}/package.json: no "repository" (npm provenance needs it)`);
  if (!Array.isArray(m.files) || !m.files.includes('dist')) {
    problems.push(`${where}/package.json: "files" must include "dist"`);
  }
  for (const key of ['main', 'types']) {
    if (typeof m[key] === 'string' && files.length > 0 && !(await exists(join(pkg.dir, m[key])))) {
      problems.push(`${where}/package.json: "${key}" points to ${m[key]}, which the build did not produce`);
    }
  }
  if (m.bin) {
    const bins = typeof m.bin === 'string' ? [m.bin] : Object.values(m.bin);
    for (const b of bins) {
      if (files.length > 0 && !(await exists(join(pkg.dir, b)))) {
        problems.push(`${where}/package.json: bin ${b} was not produced by the build`);
      }
    }
  }
  // The generator stamps GENERATOR_VERSION into every app's manifest: a build whose constant is
  // not this package's version would publish a generator that says it is another (0.1.26 went
  // out saying 0.1.25 because the release skipped version.mjs; P24-66).
  if (m.name === '@solobrand/generator' && files.length > 0) {
    const built = join(dist, 'manifest', 'version.js');
    const src = (await exists(built)) ? await readFile(built, 'utf8') : '';
    const found = /GENERATOR_VERSION\s*=\s*['"]([^'"]*)['"]/.exec(src)?.[1];
    if (found !== m.version) {
      problems.push(`${where}: dist says GENERATOR_VERSION ${found ?? '(none)'}, package.json says ${m.version} (run node scripts/release/sync-generator-version.mjs, then build)`);
    }
  }
  if (ctx.version) {
    for (const field of ['dependencies', 'peerDependencies']) {
      for (const [dep, range] of Object.entries(m[field] ?? {})) {
        if (!ctx.workspace.has(dep)) continue;
        const ok = range === ctx.version || range === `^${ctx.version}` || range === `~${ctx.version}`;
        if (!ok) {
          problems.push(`${where}/package.json: ${field}.${dep} is "${range}", expected the lockstep version ${ctx.version}`);
        }
      }
    }
  }
  return problems;
}

/**
 * Check the whole repo (or `only` some packages).
 * @returns {Promise<{ ok: boolean, version: string | undefined, packages: { name: string, problems: string[] }[], problems: string[] }>}
 */
export async function checkRepo(root, only = []) {
  const all = publishable(await listPackages(root));
  const problems = [];
  const versions = [...new Set(all.map((p) => p.version))];
  if (all.length === 0) problems.push('no publishable @solobrand/* packages found under packages/');
  if (versions.length > 1) {
    const list = all.map((p) => `${p.name}@${p.version}`).join(', ');
    problems.push(`@solobrand/* packages are not in lockstep (one version for all): ${list}`);
  }
  const version = versions.length === 1 ? versions[0] : undefined;
  const workspace = new Set(all.map((p) => p.name));
  const selected = only.length > 0 ? all.filter((p) => only.includes(p.name)) : all;
  for (const name of only) {
    if (!workspace.has(name)) problems.push(`--only ${name}: no such publishable package`);
  }
  const packages = [];
  for (const p of selected) {
    packages.push({ name: p.name, problems: await checkPackage(p, { root, version, workspace }) });
  }
  const ok = problems.length === 0 && packages.every((p) => p.problems.length === 0);
  return { ok, version, packages, problems };
}

function parseArgs(argv) {
  const opts = { root: process.cwd(), only: [], json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root') opts.root = resolve(argv[++i] ?? '');
    else if (a === '--only') opts.only.push(argv[++i] ?? '');
    else if (a === '--json') opts.json = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(2);
  }
  if (opts.help) {
    console.log('node scripts/release/prepublish-check.mjs [--root <dir>] [--only <name>]... [--json]');
    return;
  }
  const result = await checkRepo(opts.root, opts.only);
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const p of result.problems) console.error(`✗ ${p}`);
    for (const pkg of result.packages) {
      if (pkg.problems.length === 0) console.log(`✓ ${pkg.name}`);
      else for (const p of pkg.problems) console.error(`✗ ${pkg.name}: ${p}`);
    }
    console.log(result.ok ? '\nprepublish-check: ready to publish.' : '\nprepublish-check: REFUSING to publish (see ✗ above).');
  }
  process.exit(result.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

/**
 * The tarball gate: every entry of a manifest's "files" must be in what `npm pack` produced.
 * `npm pack --ignore-scripts` skips the package's own `prepack`, and that is how
 * @solobrand/cli 0.1.0-0.1.2 reached npm without `templates/` (so `sb new` failed for
 * everyone): the manifest promised the folder and nothing checked the tarball.
 *
 * @param {Record<string, unknown>} manifest  the package.json
 * @param {string[]} packed  the paths `npm pack --json` lists (relative to the package)
 * @returns {string[]} problems (empty = ok)
 */
export function checkPackedFiles(manifest, packed) {
  const problems = [];
  const paths = packed.map((p) => p.replaceAll('\\', '/').replace(/^\.\//, '').replace(/^package\//, ''));
  for (const entry of Array.isArray(manifest.files) ? manifest.files : []) {
    if (typeof entry !== 'string' || /[*?[\]!{}]/.test(entry)) continue; // a glob may match nothing on purpose
    const want = entry.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!paths.some((p) => p === want || p.startsWith(want + '/'))) {
      problems.push(`the tarball has nothing under "${entry}", which package.json "files" promises (did its prepack run?)`);
    }
  }
  return problems;
}
