/**
 * Adopting a generated file (ownership@1, P24-180): the app takes it over, so every line is its own
 * and `sb guard` stops reporting edits outside its huecos. What adopting writes:
 *
 *  - `.solobrand/base/<path>`: the text the framework generated for it (with the file's current
 *    huecos), the base of the next three-way merge when an upgrade changes what is generated;
 *  - its manifest entry: kind `adopted` and `base`, the sha256 (LF) of that text.
 *
 * All or nothing: a protected path, a file the generator does not write, or an app.json that no
 * longer matches the manifest refuses the whole call and writes nothing. Adopting an adopted file
 * changes nothing. The Studio calls it in the same commit as the edit; `sb adopt` runs it locally.
 */
import { AppError } from '@solobrand/core';
import { MANIFEST_PATH, type FileSystem, type Manifest, type PieceGenerator } from '../contracts.js';
import { joinPath } from '../engine/fs.js';
import { collectFiles, planFiles, withAppPlugins } from '../engine/generate.js';
import { serializeManifest, skeletonHash, specHash } from '../manifest/manifest.js';
import { registeredPieces } from '../pieces/registry.js';
import { readManifest, readSpec } from '../checks/support.js';
import { baseHash, basePath, mergePath, protectedPattern } from './ownership.js';
import { scanHuecos } from '../engine/huecos.js';

export type AdoptRefusal = 'protected' | 'not_generated' | 'missing' | 'stale_spec' | 'no_manifest' | 'base_mismatch';

export interface AdoptResult {
  /** Adopted by this call. */
  readonly adopted: readonly string[];
  /** Already adopted: nothing to do. */
  readonly already: readonly string[];
  /** Why each refused path was refused; not empty ⇒ nothing was written. */
  readonly refused: readonly { readonly path: string; readonly reason: AdoptRefusal }[];
  /** Files written (the bases and the manifest), empty when refused or nothing to do. */
  readonly written: readonly string[];
}

/** The generated files edited outside their huecos (what `sb adopt --edited` takes). */
export async function editedFiles(fs: FileSystem, root: string, manifest: Manifest): Promise<string[]> {
  const out: string[] = [];
  for (const [path, entry] of Object.entries(manifest.files)) {
    if (entry.kind !== 'generated') continue;
    const current = await fs.read(joinPath(root, path));
    if (current !== null && (await skeletonHash(current)) !== entry.hash) out.push(path);
  }
  return out.sort();
}

/** adopt() with explicit pieces (tests). `paths: 'edited'` adopts every generated file edited outside its huecos. */
export async function adoptWith(fs: FileSystem, root: string, paths: readonly string[] | 'edited', pieces: readonly PieceGenerator[]): Promise<AdoptResult> {
  const manifest = await readManifest(fs, root);
  const list = paths === 'edited' ? (manifest === null ? [] : await editedFiles(fs, root, manifest)) : [...new Set(paths)].sort();
  if (manifest === null) return { adopted: [], already: [], refused: list.map((path) => ({ path, reason: 'no_manifest' as const })), written: [] };

  const refused: { path: string; reason: AdoptRefusal }[] = [];
  const already: string[] = [];
  const wanted: string[] = [];
  for (const path of list) {
    const entry = manifest.files[path];
    if (protectedPattern(path) !== null) refused.push({ path, reason: 'protected' });
    else if (entry === undefined || entry.kind === 'once') refused.push({ path, reason: 'not_generated' });
    else if (entry.kind === 'adopted') already.push(path);
    else if ((await fs.read(joinPath(root, path))) === null) refused.push({ path, reason: 'missing' });
    else wanted.push(path);
  }
  if (wanted.length === 0 || refused.length > 0) return { adopted: [], already, refused, written: [] };

  // The base is what the framework generates now: only meaningful when app.json is the one the manifest was written from.
  const spec = await readSpec(fs, root);
  if (!spec.ok || (await specHash(spec.spec)) !== manifest.spec) return { adopted: [], already, refused: wanted.map((path) => ({ path, reason: 'stale_spec' as const })), written: [] };
  const files = collectFiles(spec.spec, await withAppPlugins(fs, root, pieces, manifest)).filter((f) => wanted.includes(f.path));
  const planned = new Map((await planFiles(files, fs, root)).map((p) => [p.file.path, p.contents ?? p.file.contents]));

  const files2 = { ...manifest.files };
  const writes: { path: string; contents: string }[] = [];
  for (const path of wanted) {
    const base = planned.get(path);
    const entry = manifest.files[path];
    // The base must be the text the manifest recorded (same skeleton); otherwise the generator moved on: `sb generate` first.
    if (base === undefined || entry === undefined || (await skeletonHash(base)) !== entry.hash) {
      refused.push({ path, reason: 'base_mismatch' });
      continue;
    }
    files2[path] = { ...entry, kind: 'adopted', base: await baseHash(base) };
    writes.push({ path: basePath(path), contents: base });
  }
  if (refused.length > 0) return { adopted: [], already, refused, written: [] };

  writes.push({ path: MANIFEST_PATH, contents: serializeManifest({ ...manifest, files: files2 }) });
  for (const w of writes) await fs.write(joinPath(root, w.path), w.contents);
  return { adopted: wanted, already, refused: [], written: writes.map((w) => w.path) };
}

/** Adopts `paths` (or every edited generated file). See the module comment. */
export async function adopt(fs: FileSystem, root: string, paths: readonly string[] | 'edited'): Promise<AdoptResult> {
  return adoptWith(fs, root, paths, await registeredPieces());
}

/** For callers that want an exception: throws `invalid_state` with the refusals. */
export function assertAdopted(result: AdoptResult): void {
  if (result.refused.length > 0) throw new AppError('invalid_state', 'generator.adopt.refused', { params: { paths: result.refused.map((r) => `${r.path} (${r.reason})`).join(', ') } });
}

export type ResolveRefusal = 'not_adopted' | 'no_merge' | 'markers_left' | 'missing' | 'stale_spec' | 'no_manifest';

export interface ResolveResult {
  readonly resolved: readonly string[];
  readonly refused: readonly { readonly path: string; readonly reason: ResolveRefusal }[];
  readonly written: readonly string[];
  /** Merge files to delete (`.solobrand/merges/<path>`); deleted when the filesystem can. */
  readonly removed: readonly string[];
}

const MARKER = /^(?:<<<<<<< app|\|\|\|\|\|\|\| base|=======|>>>>>>> framework)$/m;

/**
 * The person resolved a merge (P24-180): the file as it is now is the app's answer to the framework's
 * change. The base moves to what the framework generates now, the entry follows, and the waiting merge
 * is deleted, so the next `sb generate` does not merge the same change again. All or nothing: a file
 * that is not adopted, has no waiting merge, or still has conflict markers refuses the call.
 */
export async function resolveWith(fs: FileSystem, root: string, paths: readonly string[], pieces: readonly PieceGenerator[]): Promise<ResolveResult> {
  const manifest = await readManifest(fs, root);
  const list = [...new Set(paths)].sort();
  if (manifest === null) return { resolved: [], refused: list.map((path) => ({ path, reason: 'no_manifest' as const })), written: [], removed: [] };
  const refused: { path: string; reason: ResolveRefusal }[] = [];
  for (const path of list) {
    const current = await fs.read(joinPath(root, path));
    if (manifest.files[path]?.kind !== 'adopted') refused.push({ path, reason: 'not_adopted' });
    else if ((await fs.read(joinPath(root, mergePath(path)))) === null) refused.push({ path, reason: 'no_merge' });
    else if (current === null) refused.push({ path, reason: 'missing' });
    else if (MARKER.test(current.replace(/\r\n/g, '\n'))) refused.push({ path, reason: 'markers_left' });
  }
  if (refused.length > 0 || list.length === 0) return { resolved: [], refused, written: [], removed: [] };
  const spec = await readSpec(fs, root);
  if (!spec.ok || (await specHash(spec.spec)) !== manifest.spec) return { resolved: [], refused: list.map((path) => ({ path, reason: 'stale_spec' as const })), written: [], removed: [] };
  const files = collectFiles(spec.spec, await withAppPlugins(fs, root, pieces, manifest)).filter((f) => list.includes(f.path));
  const planned = new Map((await planFiles(files, fs, root)).map((p) => [p.file.path, p.contents ?? p.file.contents]));
  const entries = { ...manifest.files };
  const writes: { path: string; contents: string }[] = [];
  for (const path of list) {
    const next = planned.get(path);
    const entry = manifest.files[path];
    if (next === undefined || entry === undefined) continue;
    entries[path] = { ...entry, hash: await skeletonHash(next), huecos: scanHuecos(next).huecos.map((h) => h.name), base: await baseHash(next) };
    writes.push({ path: basePath(path), contents: next });
  }
  writes.push({ path: MANIFEST_PATH, contents: serializeManifest({ ...manifest, files: entries }) });
  for (const w of writes) await fs.write(joinPath(root, w.path), w.contents);
  const removed = list.map((path) => mergePath(path));
  if (fs.remove !== undefined) for (const m of removed) await fs.remove(joinPath(root, m));
  return { resolved: list, refused: [], written: writes.map((w) => w.path), removed };
}

/** See resolveWith. */
export async function resolve(fs: FileSystem, root: string, paths: readonly string[]): Promise<ResolveResult> {
  return resolveWith(fs, root, paths, await registeredPieces());
}
