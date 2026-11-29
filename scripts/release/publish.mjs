#!/usr/bin/env node
// Publishes @solobrand/* versions that are not yet on npm, in dependency order, with
// `npm publish --provenance --access public`.
//
// Two modes:
//   --plan <plan.json>   publish the tarballs that scripts/release/pack.mjs produced (the
//                        release workflow: the publish job installs and builds nothing).
//   (no --plan)          run the pre-publish gate, then publish each package directory
//                        (manual / emergency publish from a built checkout).
//
// Options: --dry-run · --no-provenance (outside GitHub Actions) · --root <dir>
//          --tags-file <path>  append "<name>@<version>\t<package dir>" per published package
//          --git-tag           also create a local annotated git tag per published package
import { spawnSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listPackages, publishable, rel, topoSort } from './lib.mjs';
import { checkRepo } from './prepublish-check.mjs';

// On Windows npm is npm.cmd, which spawnSync only runs through a shell (the args are package
// names, versions and fixed flags from this script, never user input).
const WIN = process.platform === 'win32';

/** @param {string} cmd @param {string[]} args @param {{ cwd?: string }} [opts] */
export function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: WIN });
}

/** Is `name@version` already on the registry? */
export function isPublished(name, version, exec = run) {
  const r = exec('npm', ['view', `${name}@${version}`, 'version', '--json']);
  if (r.status !== 0) {
    // E404 = the package or version does not exist yet. Anything else is a real failure.
    if (/E404|404 Not Found|is not in this registry/i.test(`${r.stderr}${r.stdout}`)) return false;
    throw new Error(`npm view ${name}@${version} failed: ${r.stderr || r.stdout}`);
  }
  return r.stdout.trim().length > 0;
}

/** Arguments for `npm publish [target]`. */
export function publishArgs({ dryRun = false, provenance = true, target } = {}) {
  const args = ['publish'];
  if (target) args.push(target);
  if (provenance) args.push('--provenance');
  args.push('--access', 'public');
  if (dryRun) args.push('--dry-run');
  return args;
}

/**
 * Validate a plan written by pack.mjs: an array of { name, version, dir, tarball }, all
 * @solobrand/*, one version, tarballs as relative .tgz paths inside the plan's folder.
 */
export function validatePlan(plan) {
  if (!Array.isArray(plan)) throw new Error('plan must be an array');
  const versions = new Set();
  for (const e of plan) {
    if (!e || typeof e.name !== 'string' || !e.name.startsWith('@solobrand/')) throw new Error(`plan: bad name ${e?.name}`);
    if (typeof e.version !== 'string' || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(e.version)) throw new Error(`plan: bad version for ${e.name}`);
    if (typeof e.tarball !== 'string' || !e.tarball.endsWith('.tgz') || isAbsolute(e.tarball) || e.tarball.includes('..') || e.tarball.includes('/')) {
      throw new Error(`plan: bad tarball for ${e.name}`);
    }
    if (typeof e.dir !== 'string' || !/^packages\/[a-z0-9-]+$/.test(e.dir)) throw new Error(`plan: bad dir for ${e.name}`);
    versions.add(e.version);
  }
  if (versions.size > 1) throw new Error(`plan: packages are not in lockstep: ${[...versions].join(', ')}`);
  return plan;
}

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const provenance = !argv.includes('--no-provenance');
  const gitTag = argv.includes('--git-tag');
  const root = resolve(arg(argv, '--root') ?? '.');
  const tagsFile = arg(argv, '--tags-file');
  const planPath = arg(argv, '--plan');

  /** @type {{ name: string, version: string, dir: string, target: string, cwd: string }[]} */
  let todo;
  if (planPath) {
    const planDir = resolve(planPath, '..');
    const plan = validatePlan(JSON.parse(await readFile(planPath, 'utf8')));
    todo = plan.map((e) => ({ name: e.name, version: e.version, dir: e.dir, target: join(planDir, e.tarball), cwd: planDir }));
  } else {
    const check = await checkRepo(root);
    if (!check.ok) {
      console.error('publish: the pre-publish check failed; nothing was published.');
      for (const p of check.problems) console.error(`  ✗ ${p}`);
      for (const pkg of check.packages) for (const p of pkg.problems) console.error(`  ✗ ${pkg.name}: ${p}`);
      process.exit(1);
    }
    todo = topoSort(publishable(await listPackages(root))).map((p) => ({
      name: p.name,
      version: p.version,
      dir: rel(root, p.dir),
      target: '',
      cwd: p.dir,
    }));
  }

  let published = 0;
  for (const p of todo) {
    if (isPublished(p.name, p.version)) {
      console.log(`= ${p.name}@${p.version} is already on npm, skipping`);
      continue;
    }
    const args = publishArgs({ dryRun, provenance, target: p.target || undefined });
    console.log(`→ npm ${args.join(' ')}  (${p.name}@${p.version})`);
    const r = spawnSync('npm', args, { cwd: p.cwd, stdio: 'inherit', shell: WIN });
    if (r.status !== 0) {
      console.error(`publish: ${p.name}@${p.version} failed. Packages published before it stay published;`);
      console.error('re-run: versions already on npm are skipped.');
      process.exit(1);
    }
    published++;
    if (dryRun) continue;
    const tag = `${p.name}@${p.version}`;
    if (tagsFile) await appendFile(tagsFile, `${tag}\t${p.dir}\n`);
    if (gitTag) {
      const t = run('git', ['tag', '-a', tag, '-m', tag], { cwd: root });
      if (t.status !== 0 && !/already exists/.test(t.stderr)) console.error(`warning: could not tag ${tag}: ${t.stderr}`);
    }
    console.log(`New tag: ${tag}`);
  }
  console.log(published === 0 ? 'publish: nothing new to publish.' : `publish: ${published} package(s) ${dryRun ? 'checked (dry run)' : 'published'}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
