// Shared helpers for the release scripts. Node-only, zero dependencies.
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

/**
 * @typedef {{ dir: string, manifest: Record<string, any>, name: string, version: string, private: boolean }} Pkg
 */

/** Every workspace package under `<root>/packages/*` that has a package.json. */
export async function listPackages(root) {
  const base = join(root, 'packages');
  /** @type {Pkg[]} */
  const out = [];
  let entries = [];
  try {
    entries = await readdir(base, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory()) continue;
    const dir = join(base, e.name);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    out.push({ dir, manifest, name: manifest.name, version: manifest.version, private: manifest.private === true });
  }
  return out;
}

/** Packages that are published: not private and in the @solobrand scope. */
export function publishable(pkgs) {
  return pkgs.filter((p) => !p.private && typeof p.name === 'string' && p.name.startsWith('@solobrand/'));
}

/** Recursively list files under `dir` (empty if it does not exist). */
export async function walk(dir) {
  /** @type {string[]} */
  const files = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walk(p)));
    else if (e.isFile()) files.push(p);
  }
  return files;
}

export async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Order packages so each comes after the workspace packages it depends on
 * (dependencies + peerDependencies). Throws on a cycle.
 */
export function topoSort(pkgs) {
  const byName = new Map(pkgs.map((p) => [p.name, p]));
  /** @type {Pkg[]} */
  const out = [];
  const state = new Map();
  const visit = (p, trail) => {
    const s = state.get(p.name);
    if (s === 'done') return;
    if (s === 'visiting') throw new Error(`dependency cycle: ${[...trail, p.name].join(' -> ')}`);
    state.set(p.name, 'visiting');
    const deps = { ...(p.manifest.dependencies ?? {}), ...(p.manifest.peerDependencies ?? {}) };
    for (const d of Object.keys(deps).sort()) {
      const dep = byName.get(d);
      if (dep) visit(dep, [...trail, p.name]);
    }
    state.set(p.name, 'done');
    out.push(p);
  };
  for (const p of pkgs) visit(p, []);
  return out;
}

export function rel(root, p) {
  return relative(root, p).split('\\').join('/');
}

/**
 * P24-66: the generator writes its own version into every manifest (`GENERATOR_VERSION`, a
 * constant: the built code cannot read package.json). After `changeset version` bumps the
 * packages, this rewrites the constant to the generator's new version, so a release never
 * breaks the test that keeps the two equal. Returns the version written.
 * @param {string} root
 * @returns {Promise<string>}
 */
export async function syncGeneratorVersion(root) {
  const pkg = JSON.parse(await readFile(join(root, 'packages/generator/package.json'), 'utf8'));
  const version = String(pkg.version);
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`generator package.json: not a version: ${version}`);
  const file = join(root, 'packages/generator/src/manifest/version.ts');
  const src = await readFile(file, 'utf8');
  const pattern = /export const GENERATOR_VERSION = '[^']*';/;
  if (!pattern.test(src)) throw new Error(`${rel(root, file)}: no GENERATOR_VERSION constant to rewrite`);
  const next = src.replace(pattern, `export const GENERATOR_VERSION = '${version}';`);
  if (next !== src) await writeFile(file, next);
  return version;
}

/**
 * Internal peerDependencies (one @solobrand/* package that peers another, e.g. platform → auth)
 * and the "fixed" group: changesets bumps a peer dependent to a MAJOR whenever the peer's new
 * version leaves the declared range. On 0.x a caret range (`^0.2.0`) never holds the next minor,
 * so one `minor` changeset would push the whole group to 1.0.0. The version step therefore
 * opens every internal peer to `>=<current> <1` before `changeset version` (with
 * `onlyUpdatePeerDependentsWhenOutOfRange` in .changeset/config.json the minor then stays a minor)
 * and pins it back to `^<new>` afterwards, the lockstep range the pre-publish gate accepts.
 * From 1.0 on, `^` covers minors and this is a no-op for ranges already in `^`.
 * @param {string} root
 * @param {'open' | 'pin'} mode
 * @returns {Promise<string[]>} `name: dep range` lines that changed
 */
export async function setInternalPeerRanges(root, mode) {
  const pkgs = publishable(await listPackages(root));
  const names = new Set(pkgs.map((p) => p.name));
  const changed = [];
  for (const p of pkgs) {
    const peers = p.manifest.peerDependencies;
    if (!peers) continue;
    let dirty = false;
    for (const dep of Object.keys(peers)) {
      if (!names.has(dep)) continue;
      const next = mode === 'open' ? `>=${p.version} <1` : `^${p.version}`;
      if (mode === 'open' && !/^0\./.test(p.version)) continue;
      if (peers[dep] === next) continue;
      peers[dep] = next;
      dirty = true;
      changed.push(`${p.name}: ${dep} ${next}`);
    }
    if (dirty) await writeFile(join(p.dir, 'package.json'), `${JSON.stringify(p.manifest, null, 2)}\n`);
  }
  return changed;
}
