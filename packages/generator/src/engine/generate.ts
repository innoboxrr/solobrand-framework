/**
 * The engine: app.json → files, deterministically.
 *
 * 1. Every piece runs once with `model = null` and once per model (spec order);
 *    the files are sorted by path. Two pieces writing the same path — or two
 *    paths that differ only in case, which are one file on Windows/macOS — is
 *    an error.
 * 2. For each file: `once` files are written only if missing. `generated`
 *    files get their huecos back from the file on disk, by name.
 * 3. A hueco on disk that the new file no longer has (renamed, or its file is
 *    gone) is an orphan: its body goes to `.solobrand/orphans/<path>/<name>.txt`
 *    and is reported. Code inside a hueco is never lost.
 * 4. A generated file whose skeleton no longer matches the manifest was edited
 *    outside its huecos (AUD-41): the run is refused, and nothing is written,
 *    unless `force` — then the whole file is first kept as
 *    `.solobrand/orphans/<path>/__file__.txt`. Code outside huecos is never
 *    lost silently either.
 * 5. Line endings: files are read with `\r\n` taken as `\n`, and a rewritten
 *    file keeps the line ending it had (new files are LF) (AUD-39).
 * 6. The manifest is rewritten. `dryRun` writes nothing and reports the same.
 *    Every write is collected first and, when the file system can confine
 *    writes, all of them are checked before the first one (SEC-019).
 */
import { AppError } from '@solobrand/core';
import { MANIFEST_PATH, type AppSpec, type FileSystem, type GenerateOptions, type GenerateReport, type GeneratedFile, type Manifest, type ManifestEntry, type PieceGenerator } from '../contracts.js';
import { finding, pluginActionIds, type CheckFinding } from '../checks/support.js';
import { buildManifest, parseManifest, serializeManifest, skeletonHash } from '../manifest/manifest.js';
import { registeredPieces } from '../pieces/registry.js';
import { APP_COMPOSITION, appPluginsPiece, discoverAppPlugins } from '../plugins/index.js';
import { specError, validateSpec } from '../spec/parse.js';
import { isConfined, isSafeRelativePath, joinPath, writeUnder } from './fs.js';
import { huecoBodies, restoreHuecos, scanHuecos, toLf } from './huecos.js';
import { merge3 } from './merge.js';
import { baseHash, basePath, mergePath } from '../ownership/ownership.js';

export const ORPHANS_DIR = '.solobrand/orphans';

/** Orphan name under which a whole file is kept (unbalanced hueco markers, or `force` over an edited skeleton). */
export const BROKEN_FILE = '__file__';

export interface OrphanHueco {
  /** The file the hueco lived in. */
  readonly path: string;
  readonly name: string;
  /** Where its body was kept (root-relative). */
  readonly orphan: string;
}

/** `GenerateOptions` plus what the engine adds. */
export interface EngineOptions extends GenerateOptions {
  /**
   * Overwrite generated files that were edited outside their huecos. Each one is
   * kept whole in `.solobrand/orphans/<path>/__file__.txt` first. Without it such
   * a file refuses the whole run (`refused`), and nothing is written.
   */
  readonly force?: boolean;
}

export interface EngineReport extends GenerateReport {
  readonly orphans: readonly OrphanHueco[];
  /** Files the previous manifest listed that this spec no longer produces (left on disk). */
  readonly obsolete: readonly string[];
  /** Every file this spec produces, sorted (what the manifest now lists). */
  readonly files: readonly string[];
  /**
   * Generated files edited outside their huecos that this run would overwrite (AUD-41).
   * Not empty ⇒ nothing was written (run again with `force` to keep each one in
   * orphans and regenerate it).
   */
  readonly refused: readonly CheckFinding[];
  /** Adopted files the framework's change merged into cleanly (P24-180). */
  readonly merged: readonly string[];
  /** Adopted files whose merge conflicts: the file is left as it is and the merge waits in `.solobrand/merges/<path>`. */
  readonly conflicts: readonly string[];
}

export interface PlannedFile {
  readonly file: GeneratedFile;
  /** Bytes the file should have on disk (huecos restored, its line ending kept). `null` for a `once` file that already exists. */
  readonly contents: string | null;
  readonly current: string | null;
  readonly orphans: readonly { name: string; lines: readonly string[] }[];
}

const byPath = (a: { path: string }, b: { path: string }): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Runs the pieces: every file the spec produces, sorted by path, checked. */
export function collectFiles(spec: AppSpec, pieces: readonly PieceGenerator[]): GeneratedFile[] {
  const files = new Map<string, GeneratedFile>();
  const add = (piece: PieceGenerator, f: GeneratedFile): void => {
    if (!isSafeRelativePath(f.path) || f.path === MANIFEST_PATH || f.path.startsWith(`${ORPHANS_DIR}/`)) {
      throw new AppError('internal', 'generator.engine.unsafe_path', { params: { path: f.path, piece: piece.name } });
    }
    // AUD-43: on Windows and macOS `a/User.ts` and `a/user.ts` are the same file.
    const key = f.path.toLowerCase();
    const prev = files.get(key);
    if (prev) throw new AppError('internal', 'generator.engine.duplicate_path', { params: { path: f.path, piece: piece.name, other: prev.generator } });
    const scan = scanHuecos(f.contents);
    if (scan.problems.length > 0) throw new AppError('internal', 'generator.engine.broken_hueco', { params: { path: f.path, line: scan.problems[0]?.line ?? 0 } });
    files.set(key, f);
  };
  for (const piece of pieces) {
    for (const f of piece.generate(spec, null)) add(piece, f);
    for (const [name, model] of Object.entries(spec.models)) for (const f of piece.generate(spec, { name, spec: model })) add(piece, f);
  }
  return [...files.values()].sort(byPath);
}

export function orphanPath(path: string, name: string): string {
  return `${ORPHANS_DIR}/${path}/${name.replace(/[^A-Za-z0-9_.-]/g, '_')}.txt`;
}

async function readManifest(fs: FileSystem, root: string): Promise<Manifest | null> {
  return parseManifest(await fs.read(joinPath(root, MANIFEST_PATH)));
}

/** The text with the line ending `like` uses (its first line break); LF when `like` has none or is `null`. */
export function withEolOf(text: string, like: string | null): string {
  const nl = like?.indexOf('\n') ?? -1;
  return like !== null && nl > 0 && like[nl - 1] === '\r' ? text.replace(/\r?\n/g, '\r\n') : text;
}

/** What each file should look like now, given what is on disk. Writes nothing. */
export async function planFiles(files: readonly GeneratedFile[], fs: FileSystem, root: string): Promise<PlannedFile[]> {
  const out: PlannedFile[] = [];
  for (const file of files) {
    const current = await fs.read(joinPath(root, file.path));
    if (file.kind === 'once') {
      out.push({ file, contents: current === null ? file.contents : null, current, orphans: [] });
      continue;
    }
    if (current === null) {
      out.push({ file, contents: file.contents, current, orphans: [] });
      continue;
    }
    const lf = toLf(current);
    const saved = huecoBodies(lf);
    const { text, restored } = restoreHuecos(file.contents, saved);
    const orphans = [...saved.entries()].filter(([name]) => !restored.includes(name)).map(([name, lines]) => ({ name, lines }));
    // Unbalanced markers: the code between them cannot be told apart, so the whole file is kept before it is rewritten.
    if (scanHuecos(lf).problems.length > 0 && text !== lf) orphans.push({ name: BROKEN_FILE, lines: lf.split('\n') });
    // Same text in another line ending is the same file: it stays as it is.
    out.push({ file, contents: text === lf ? current : withEolOf(text, current), current, orphans });
  }
  return out;
}

interface PendingWrite {
  readonly path: string;
  readonly contents: string;
}

async function keepOrphan(fs: FileSystem, root: string, writes: PendingWrite[], path: string, name: string, lines: readonly string[]): Promise<OrphanHueco> {
  const base = orphanPath(path, name);
  let orphan = base;
  const body = `${lines.join('\n')}\n`;
  // Never overwrite an older orphan with different code (on disk, or kept earlier in this run): number the new one.
  for (let n = 2; ; n++) {
    const pending = writes.find((w) => w.path === orphan);
    const existing = pending !== undefined ? pending.contents : await fs.read(joinPath(root, orphan));
    if (existing === null || existing === body) break;
    orphan = base.replace(/\.txt$/, `.${n}.txt`);
  }
  if (!writes.some((w) => w.path === orphan)) writes.push({ path: orphan, contents: body });
  return { path, name, orphan };
}

/**
 * The pieces plus the app's plugin composition (plugins/*, themes/*). The composition is produced
 * once the app has any plugin or theme, or declares a host (`host/package.json`), and kept (empty) after the last one goes, so the app's
 * imports never break. generate, verify and guard all use this, so they agree on what is produced.
 */
export async function withAppPlugins(fs: FileSystem, root: string, pieces: readonly PieceGenerator[], previous: { readonly files: Readonly<Record<string, unknown>> } | null): Promise<readonly PieceGenerator[]> {
  const found = await discoverAppPlugins(fs, root);
  const usesPlugins = found.plugins.length > 0 || found.themes.length > 0 || Object.keys(found.host).length > 0 || previous?.files[APP_COMPOSITION] !== undefined;
  return usesPlugins ? [...pieces, appPluginsPiece(found)] : pieces;
}

/** generate() with explicit pieces (tests, the CLI with plugins). */
export async function generateWith(spec: AppSpec, fs: FileSystem, options: EngineOptions, pieces: readonly PieceGenerator[]): Promise<EngineReport> {
  const root = options.root;
  const dryRun = options.dryRun === true;
  const force = options.force === true;
  // SEC-009: the spec is checked here too, whoever calls generate(): no piece ever sees an unvalidated name.
  const issues = validateSpec(spec, { pluginActions: await pluginActionIds(fs, root) });
  if (issues.length > 0) throw specError(issues);
  const previous = await readManifest(fs, root);
  const files = collectFiles(spec, await withAppPlugins(fs, root, pieces, previous));
  const planned = await planFiles(files, fs, root);

  const written: string[] = [];
  const unchanged: string[] = [];
  const skipped: string[] = [];
  const orphans: OrphanHueco[] = [];
  const refused: CheckFinding[] = [];
  // Every write is collected first: orphans, files, the manifest. Nothing is written until the
  // run is known to be allowed (AUD-41) and every target to land inside the app (SEC-019).
  const writes: PendingWrite[] = [];

  // An adopted file is the app's (ownership@1): left as it is until the three-way merge lands.
  const adopted = new Set(planned.filter((p) => previous?.files[p.file.path]?.kind === 'adopted' && p.current !== null).map((p) => p.file.path));

  // Adopted files: the framework's change since the base is merged into the app's text (three-way).
  const merged: string[] = [];
  const conflicts: string[] = [];
  const removes: string[] = [];
  const adoptedEntries = new Map<string, ManifestEntry>();
  for (const p of planned) {
    const path = p.file.path;
    const prev = previous?.files[path];
    if (!adopted.has(path) || prev === undefined || p.current === null) continue;
    adoptedEntries.set(path, prev);
    const next = p.contents ?? p.file.contents;
    const base = await fs.read(joinPath(root, basePath(path)));
    if (base === null || toLf(base) === toLf(next)) continue;
    const r = merge3(base, p.current, next);
    if (!r.clean) {
      conflicts.push(path);
      writes.push({ path: mergePath(path), contents: r.text });
      continue;
    }
    const text = withEolOf(r.text, p.current);
    if (text !== p.current) {
      merged.push(path);
      writes.push({ path, contents: text });
    }
    writes.push({ path: basePath(path), contents: next });
    adoptedEntries.set(path, { ...prev, hash: await skeletonHash(next), huecos: scanHuecos(next).huecos.map((h) => h.name), base: await baseHash(next) });
    if ((await fs.read(joinPath(root, mergePath(path)))) !== null) removes.push(mergePath(path));
  }

  for (const p of planned) {
    if (adopted.has(p.file.path)) {
      if (merged.includes(p.file.path)) written.push(p.file.path);
      else unchanged.push(p.file.path);
      continue;
    }
    for (const o of p.orphans) {
      // An empty hueco holds no code: nothing to keep.
      if (o.lines.every((l) => l.trim() === '')) continue;
      orphans.push(await keepOrphan(fs, root, writes, p.file.path, o.name, o.lines));
    }
    if (p.contents === null) {
      skipped.push(p.file.path);
    } else if (p.contents === p.current) {
      unchanged.push(p.file.path);
    } else {
      // AUD-41: a skeleton that is not the one the manifest recorded was edited by hand.
      const entry = previous?.files[p.file.path];
      const edited = p.current !== null && p.file.kind === 'generated' && entry !== undefined && entry.kind === 'generated' && entry.hash !== (await skeletonHash(p.current));
      if (edited) {
        if (!force) refused.push(finding('edited_outside_hueco', p.file.path, 'generator.finding.refused_overwrite'));
        else if (!p.orphans.some((o) => o.name === BROKEN_FILE)) orphans.push(await keepOrphan(fs, root, writes, p.file.path, BROKEN_FILE, toLf(p.current ?? '').split('\n')));
      }
      written.push(p.file.path);
      writes.push({ path: p.file.path, contents: p.contents });
    }
  }

  const produced = new Set(files.map((f) => f.path));
  const obsolete = Object.keys(previous?.files ?? {})
    .filter((path) => !produced.has(path))
    .sort();
  for (const path of obsolete) {
    if (previous?.files[path]?.kind !== 'generated') continue;
    const current = await fs.read(joinPath(root, path));
    if (current === null) continue;
    for (const [name, lines] of huecoBodies(current)) {
      if (lines.every((l) => l.trim() === '')) continue;
      orphans.push(await keepOrphan(fs, root, writes, path, name, lines));
    }
  }

  if (refused.length > 0) return { written: [], unchanged, skipped, orphans: [], obsolete, files: files.map((f) => f.path), refused, merged: [], conflicts: [] };

  // The manifest describes the files as they now are on disk (once files: as they were generated).
  const built = await buildManifest(spec, files);
  const manifest = adopted.size === 0 ? built : { ...built, files: Object.fromEntries(Object.entries(built.files).map(([path, e]) => [path, adoptedEntries.get(path) ?? e])) };
  const text = serializeManifest(manifest);
  const manifestPath = joinPath(root, MANIFEST_PATH);
  if ((await fs.read(manifestPath)) !== text) {
    written.push(MANIFEST_PATH);
    writes.push({ path: MANIFEST_PATH, contents: text });
  } else {
    unchanged.push(MANIFEST_PATH);
  }

  if (!dryRun) {
    if (isConfined(fs)) for (const w of writes) await fs.assertInside(root, w.path);
    for (const w of writes) await writeUnder(fs, root, w.path, w.contents);
    // A merge that waited for a person and now merges cleanly is done.
    if (fs.remove !== undefined) for (const path of removes) await fs.remove(joinPath(root, path));
  }

  return { written, unchanged, skipped, orphans, obsolete, files: files.map((f) => f.path), refused, merged, conflicts };
}

/** What `composeAppPlugins` did. */
export interface ComposeReport {
  readonly written: readonly string[];
  readonly unchanged: readonly string[];
}

/**
 * Only the app's plugin composition (`sb generate --plugins`): after a plugin or theme folder was
 * copied in or taken out (SoloBrand's marketplace, P24-116), write the composition files and their
 * manifest entries, and touch nothing else. Every other generated file stays exactly as it is,
 * even one edited outside its huecos: that is `sb verify`'s to report, never this command's to
 * "fix". The plugin checks are the same as `sb generate`'s (a broken manifest, texts, migration
 * prefixes, cross imports…): they throw, and nothing is written. The app must have been generated
 * once (`.solobrand/manifest.json`).
 */
export async function composeAppPlugins(spec: AppSpec, fs: FileSystem, options: Pick<EngineOptions, 'root' | 'dryRun'>): Promise<ComposeReport> {
  const root = options.root;
  // The composition only needs the app's name: a new app (no model yet) installs plugins too.
  const issues = validateSpec(spec, { pluginActions: await pluginActionIds(fs, root) }).filter((i) => i.key !== 'generator.spec.no_models');
  if (issues.length > 0) throw specError(issues);
  const previous = await readManifest(fs, root);
  if (previous === null) throw new Error('generator: no .solobrand/manifest.json; run `sb generate` once first');
  const pieces = await withAppPlugins(fs, root, [], previous);
  const files = collectFiles(spec, pieces);
  const planned = await planFiles(files, fs, root);

  const written: string[] = [];
  const unchanged: string[] = [];
  const writes: PendingWrite[] = [];
  for (const p of planned) {
    if (p.contents === null || p.contents === p.current) {
      unchanged.push(p.file.path);
      continue;
    }
    written.push(p.file.path);
    writes.push({ path: p.file.path, contents: p.contents });
  }

  // The manifest keeps every other entry (and its spec hash) as it was. Its framework is the
  // generator that wrote the generated files: this one, once the composition is all there is
  // (no model yet: `sb upgrade` of a new app); otherwise the full generate that wrote the rest.
  const own = await buildManifest(spec, files);
  const onlyComposition = Object.keys(spec.models ?? {}).length === 0;
  const manifest = { ...previous, ...(onlyComposition ? { framework: own.framework } : {}), files: { ...previous.files, ...own.files } };
  const text = serializeManifest(manifest);
  const manifestPath = joinPath(root, MANIFEST_PATH);
  if ((await fs.read(manifestPath)) !== text) {
    written.push(MANIFEST_PATH);
    writes.push({ path: MANIFEST_PATH, contents: text });
  } else {
    unchanged.push(MANIFEST_PATH);
  }

  if (options.dryRun !== true) {
    if (isConfined(fs)) for (const w of writes) await fs.assertInside(root, w.path);
    for (const w of writes) await writeUnder(fs, root, w.path, w.contents);
  }
  return { written, unchanged };
}

/** app.json → files, with the registered pieces. */
export async function generate(spec: AppSpec, fs: FileSystem, options: EngineOptions): Promise<EngineReport> {
  return generateWith(spec, fs, options, await registeredPieces());
}
