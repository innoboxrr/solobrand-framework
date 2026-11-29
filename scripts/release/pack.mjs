#!/usr/bin/env node
// Release step 1 (no secrets): run the pre-publish gate, then `npm pack` every
// @solobrand/* version that is not yet on npm, in dependency order, into <out>/, and write
// <out>/plan.json for publish.mjs --plan. The publish job then installs and builds nothing.
//
// Usage: node scripts/release/pack.mjs --out <dir> [--root <dir>]
// Exit 0 with an empty plan when everything is already published.
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listPackages, publishable, rel, topoSort } from './lib.mjs';
import { checkPackedFiles, checkRepo } from './prepublish-check.mjs';
import { isPublished, run } from './publish.mjs';

async function main() {
  const argv = process.argv.slice(2);
  const get = (f) => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(get('--root') ?? '.');
  const outArg = get('--out');
  if (!outArg) {
    console.error('usage: node scripts/release/pack.mjs --out <dir> [--root <dir>]');
    process.exit(2);
  }
  const out = resolve(outArg);

  const check = await checkRepo(root);
  if (!check.ok) {
    console.error('pack: the pre-publish check failed; nothing will be published.');
    for (const p of check.problems) console.error(`  ✗ ${p}`);
    for (const pkg of check.packages) for (const p of pkg.problems) console.error(`  ✗ ${pkg.name}: ${p}`);
    process.exit(1);
  }

  await mkdir(out, { recursive: true });
  const plan = [];
  for (const p of topoSort(publishable(await listPackages(root)))) {
    if (isPublished(p.name, p.version)) {
      console.log(`= ${p.name}@${p.version} is already on npm`);
      continue;
    }
    let info;
    try {
      info = packOne(p, out);
    } catch (e) {
      console.error(`pack: ${e instanceof Error ? e.message : e}`);
      process.exit(1);
    }
    plan.push({ name: p.name, version: p.version, dir: rel(root, p.dir), tarball: info.filename.replace(/^.*\//, '') });
    console.log(`+ ${p.name}@${p.version} → ${info.filename}`);
  }
  await writeFile(join(out, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
  console.log(`pack: ${plan.length} package(s) to publish.`);
}

/**
 * `npm pack` one package into `out` and return what npm said about the tarball.
 *
 * `--ignore-scripts` stays (no dependency's install script runs in the release), but the
 * package's OWN `prepack` / `postpack` run explicitly around it: @solobrand/cli copies the
 * app template in its prepack, and without it 0.1.0-0.1.2 shipped with no `templates/`.
 * Then the tarball must hold every "files" entry, or nothing is published.
 *
 * @param {{ name: string, dir: string, manifest: Record<string, any> }} p
 * @param {string} out
 * @param {typeof run} exec
 */
export function packOne(p, out, exec = run) {
  const scripts = p.manifest.scripts ?? {};
  const npmRun = (name) => {
    if (typeof scripts[name] !== 'string') return;
    const r = exec('npm', ['run', name], { cwd: p.dir });
    if (r.status !== 0) throw new Error(`${name} failed for ${p.name}: ${r.stderr || r.stdout}`);
  };
  npmRun('prepack');
  try {
    const r = exec('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', out], { cwd: p.dir });
    if (r.status !== 0) throw new Error(`npm pack failed for ${p.name}: ${r.stderr}`);
    const info = JSON.parse(r.stdout)[0];
    const problems = checkPackedFiles(p.manifest, (info.files ?? []).map((f) => f.path));
    if (problems.length > 0) throw new Error(`${p.name}: ${problems.join('; ')}`);
    return info;
  } finally {
    npmRun('postpack');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
