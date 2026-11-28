#!/usr/bin/env node
// Publishes every @solobrand/* package whose version is not yet on npm, in dependency
// order, with `npm publish --provenance --access public`. Runs the pre-publish gate first
// and publishes nothing if it fails. Tags each published package `<name>@<version>` and
// prints `New tag: <name>@<version>` (the line changesets/action reads to push tags and
// create GitHub releases).
//
// Usage: node scripts/release/publish.mjs [--dry-run] [--no-provenance] [--root <dir>]
//   --dry-run        passes --dry-run to npm publish and creates no tags
//   --no-provenance  for a manual publish outside GitHub Actions (provenance needs OIDC)
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listPackages, publishable, topoSort } from './lib.mjs';
import { checkRepo } from './prepublish-check.mjs';

/** @param {string} cmd @param {string[]} args @param {{ cwd?: string }} [opts] */
function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, { cwd: opts.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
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

/** Arguments for `npm publish`. */
export function publishArgs({ dryRun = false, provenance = true } = {}) {
  const args = ['publish', '--access', 'public'];
  if (provenance) args.splice(1, 0, '--provenance');
  if (dryRun) args.push('--dry-run');
  return args;
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const provenance = !argv.includes('--no-provenance');
  const rootIdx = argv.indexOf('--root');
  const root = rootIdx >= 0 ? resolve(argv[rootIdx + 1] ?? '.') : process.cwd();

  const check = await checkRepo(root);
  if (!check.ok) {
    console.error('publish: the pre-publish check failed; nothing was published.');
    for (const p of check.problems) console.error(`  ✗ ${p}`);
    for (const pkg of check.packages) for (const p of pkg.problems) console.error(`  ✗ ${pkg.name}: ${p}`);
    process.exit(1);
  }

  const pkgs = topoSort(publishable(await listPackages(root)));
  let published = 0;
  for (const p of pkgs) {
    if (isPublished(p.name, p.version)) {
      console.log(`= ${p.name}@${p.version} is already on npm, skipping`);
      continue;
    }
    console.log(`→ npm ${publishArgs({ dryRun, provenance }).join(' ')}  (${p.name}@${p.version})`);
    const r = spawnSync('npm', publishArgs({ dryRun, provenance }), { cwd: p.dir, stdio: 'inherit' });
    if (r.status !== 0) {
      console.error(`publish: ${p.name}@${p.version} failed. Packages published before it stay published;`);
      console.error('re-run this script after fixing the cause: it skips versions already on npm.');
      process.exit(1);
    }
    published++;
    if (!dryRun) {
      const tag = `${p.name}@${p.version}`;
      const t = run('git', ['tag', '-a', tag, '-m', tag], { cwd: root });
      if (t.status !== 0 && !/already exists/.test(t.stderr)) console.error(`warning: could not tag ${tag}: ${t.stderr}`);
      console.log(`New tag: ${tag}`);
    }
  }
  console.log(published === 0 ? 'publish: nothing new to publish.' : `publish: ${published} package(s) ${dryRun ? 'checked (dry run)' : 'published'}.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
