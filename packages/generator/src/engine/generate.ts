/**
 * The engine: app.json → files, deterministically.
 *
 * 1. Every piece runs once with `model = null` and once per model (spec order);
 *    the files are sorted by path. Two pieces writing the same path is an error.
 * 2. For each file: `once` files are written only if missing. `generated`
 *    files get their huecos back from the file on disk, by name.
 * 3. A hueco on disk that the new file no longer has (renamed, or its file is
 *    gone) is an orphan: its body goes to `.solobrand/orphans/<path>/<name>.txt`
 *    and is reported. Code inside a hueco is never lost.
 * 4. The manifest is rewritten. `dryRun` writes nothing and reports the same.
 */
import { AppError } from '@solobrand/core';
import { MANIFEST_PATH, type AppSpec, type FileSystem, type GenerateOptions, type GenerateReport, type GeneratedFile, type Manifest, type PieceGenerator } from '../contracts.js';
import { buildManifest, parseManifest, serializeManifest } from '../manifest/manifest.js';
import { registeredPieces } from '../pieces/registry.js';
import { specError, validateSpec } from '../spec/parse.js';
import { isSafeRelativePath, joinPath } from './fs.js';
import { huecoBodies, restoreHuecos, scanHuecos } from './huecos.js';

export const ORPHANS_DIR = '.solobrand/orphans';

/** Orphan name under which a file with unbalanced hueco markers is kept whole. */
export const BROKEN_FILE = '__file__';

export interface OrphanHueco {
  /** The file the hueco lived in. */
  readonly path: string;
  readonly name: string;
  /** Where its body was kept (root-relative). */
  readonly orphan: string;
}

export interface EngineReport extends GenerateReport {
  readonly orphans: readonly OrphanHueco[];
  /** Files the previous manifest listed that this spec no longer produces (left on disk). */
  readonly obsolete: readonly string[];
  /** Every file this spec produces, sorted (what the manifest now lists). */
  readonly files: readonly string[];
}

export interface PlannedFile {
  readonly file: GeneratedFile;
  /** Bytes the file should have on disk (huecos restored). `null` for a `once` file that already exists. */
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
    const prev = files.get(f.path);
    if (prev) throw new AppError('internal', 'generator.engine.duplicate_path', { params: { path: f.path, piece: piece.name, other: prev.generator } });
    const scan = scanHuecos(f.contents);
    if (scan.problems.length > 0) throw new AppError('internal', 'generator.engine.broken_hueco', { params: { path: f.path, line: scan.problems[0]?.line ?? 0 } });
    files.set(f.path, f);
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
    const saved = huecoBodies(current);
    const { text, restored } = restoreHuecos(file.contents, saved);
    const orphans = [...saved.entries()].filter(([name]) => !restored.includes(name)).map(([name, lines]) => ({ name, lines }));
    // Unbalanced markers: the code between them cannot be told apart, so the whole file is kept before it is rewritten.
    if (scanHuecos(current).problems.length > 0 && text !== current) orphans.push({ name: BROKEN_FILE, lines: current.split('\n') });
    out.push({ file, contents: text, current, orphans });
  }
  return out;
}

async function keepOrphan(fs: FileSystem, root: string, dryRun: boolean, path: string, name: string, lines: readonly string[]): Promise<OrphanHueco> {
  const base = orphanPath(path, name);
  let orphan = base;
  const body = `${lines.join('\n')}\n`;
  // Never overwrite an older orphan with different code: number the new one.
  for (let n = 2; ; n++) {
    const existing = await fs.read(joinPath(root, orphan));
    if (existing === null || existing === body) break;
    orphan = base.replace(/\.txt$/, `.${n}.txt`);
  }
  if (!dryRun) await fs.write(joinPath(root, orphan), body);
  return { path, name, orphan };
}

/** generate() with explicit pieces (tests, the CLI with plugins). */
export async function generateWith(spec: AppSpec, fs: FileSystem, options: GenerateOptions, pieces: readonly PieceGenerator[]): Promise<EngineReport> {
  const root = options.root;
  const dryRun = options.dryRun === true;
  // SEC-009: the spec is checked here too, whoever calls generate(): no piece ever sees an unvalidated name.
  const issues = validateSpec(spec);
  if (issues.length > 0) throw specError(issues);
  const files = collectFiles(spec, pieces);
  const planned = await planFiles(files, fs, root);
  const previous = await readManifest(fs, root);

  const written: string[] = [];
  const unchanged: string[] = [];
  const skipped: string[] = [];
  const orphans: OrphanHueco[] = [];

  for (const p of planned) {
    for (const o of p.orphans) {
      // An empty hueco holds no code: nothing to keep.
      if (o.lines.every((l) => l.trim() === '')) continue;
      orphans.push(await keepOrphan(fs, root, dryRun, p.file.path, o.name, o.lines));
    }
    if (p.contents === null) {
      skipped.push(p.file.path);
    } else if (p.contents === p.current) {
      unchanged.push(p.file.path);
    } else {
      written.push(p.file.path);
      if (!dryRun) await fs.write(joinPath(root, p.file.path), p.contents);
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
      orphans.push(await keepOrphan(fs, root, dryRun, path, name, lines));
    }
  }

  // The manifest describes the files as they now are on disk (once files: as they were generated).
  const manifest = await buildManifest(spec, files);
  const text = serializeManifest(manifest);
  const manifestPath = joinPath(root, MANIFEST_PATH);
  if ((await fs.read(manifestPath)) !== text) {
    written.push(MANIFEST_PATH);
    if (!dryRun) await fs.write(manifestPath, text);
  } else {
    unchanged.push(MANIFEST_PATH);
  }

  return { written, unchanged, skipped, orphans, obsolete, files: files.map((f) => f.path) };
}

/** app.json → files, with the registered pieces. */
export async function generate(spec: AppSpec, fs: FileSystem, options: GenerateOptions): Promise<EngineReport> {
  return generateWith(spec, fs, options, await registeredPieces());
}
