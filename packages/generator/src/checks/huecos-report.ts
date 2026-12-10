/**
 * `huecos@1` (P24-121/122): where an app's code may go, as data. `sb huecos --json` prints it;
 * SoloBrand's studio and chat read it (from the repo or the build artifact) instead of parsing the
 * markers themselves, and the build Action is the authority that enforces it (`sb guard`).
 *
 * And `applyEdits`, what `sb edit` runs in that Action: a batch of edits applied all or nothing,
 * only inside huecos of generated files (or whole files the app owns), checked by `guard` before a
 * single byte is written.
 */
import { MANIFEST_PATH, type FileSystem, type PieceGenerator } from '../contracts.js';
import { joinPath } from '../engine/fs.js';
import { mapHuecos, scanHuecos, splitLines, type HuecoProblem } from '../engine/huecos.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { sha256, skeletonHash } from '../manifest/manifest.js';
import { registeredPieces } from '../pieces/registry.js';
import { guardWith } from './checks.js';
import { readManifest, type CheckFinding } from './support.js';

export const HUECOS_CONTRACT = 'huecos@1';

export interface HuecoInfo {
  readonly name: string;
  /** 1-based lines of the opening and the closing marker. */
  readonly open: number;
  readonly close: number;
  /** Lines between the markers. */
  readonly lines: number;
  /** sha256 (hex) of the body: its lines joined with `\n`, no trailing newline, `\r\n` read as `\n`. */
  readonly sha256: string;
}

export interface HuecosFile {
  readonly path: string;
  /**
   * `generated`: rewritten on every `sb generate`, only its huecos are the app's. `once`: written once,
   * then the app's. `adopted`: a generated file the app took over (ownership@1); every line is the app's.
   */
  readonly kind: 'generated' | 'once' | 'adopted';
  /** False when the file is in the manifest but not on disk. */
  readonly exists: boolean;
  readonly huecos: readonly HuecoInfo[];
  /** Broken markers (unclosed, unopened, nested, duplicate): then no hueco of the file is safe to edit. */
  readonly problems: readonly HuecoProblem[];
  /** Huecos in the file the manifest does not know. */
  readonly unknown: readonly string[];
  /** Huecos the manifest lists that the file lacks. */
  readonly missing: readonly string[];
  /** A generated file whose skeleton (everything outside huecos) differs from the manifest: `sb guard` fails. */
  readonly edited: boolean;
}

export interface HuecosReport {
  readonly contract: typeof HUECOS_CONTRACT;
  /** The @solobrand/generator that read it. */
  readonly generator: string;
  /** The generator that wrote the manifest, or null without one (then `files` is empty). */
  readonly manifest: string | null;
  /** Every file the manifest lists, sorted by path. Any other file of the repo belongs to the app. */
  readonly files: readonly HuecosFile[];
}

/** Opening line → closing line of every well-formed hueco. */
function closings(text: string): Map<number, number> {
  const out = new Map<number, number>();
  const lines = splitLines(text);
  let open: number | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/^[ \t]*(?:\/\/|\{\/\*|\/\*|#|<!--)[ \t]*@hueco[ \t]+[A-Za-z0-9_.:-]+/.test(line)) open = i + 1;
    else if (/^[ \t]*(?:\/\/|\{\/\*|\/\*|#|<!--)[ \t]*@fin-hueco\b/.test(line) && open !== null) {
      out.set(open, i + 1);
      open = null;
    }
  }
  return out;
}

export async function huecosReport(fs: FileSystem, root: string): Promise<HuecosReport> {
  const manifest = await readManifest(fs, root);
  if (manifest === null) return { contract: HUECOS_CONTRACT, generator: GENERATOR_VERSION, manifest: null, files: [] };
  const files: HuecosFile[] = [];
  for (const path of Object.keys(manifest.files).sort()) {
    const entry = manifest.files[path];
    if (entry === undefined) continue;
    const kind = entry.kind;
    const text = await fs.read(joinPath(root, path));
    if (text === null) {
      files.push({ path, kind, exists: false, huecos: [], problems: [], unknown: [], missing: [...entry.huecos], edited: false });
      continue;
    }
    const scan = scanHuecos(text);
    const close = closings(text);
    const huecos: HuecoInfo[] = [];
    for (const h of scan.huecos) huecos.push({ name: h.name, open: h.line, close: close.get(h.line) ?? h.line + h.lines.length + 1, lines: h.lines.length, sha256: await sha256(h.body) });
    const names = new Set(huecos.map((h) => h.name));
    const edited = kind === 'generated' && scan.problems.length === 0 && (await skeletonHash(text)) !== entry.hash;
    files.push({
      path,
      kind,
      exists: true,
      huecos,
      problems: scan.problems,
      unknown: huecos.filter((h) => !entry.huecos.includes(h.name)).map((h) => h.name),
      missing: entry.huecos.filter((n) => !names.has(n)),
      edited,
    });
  }
  return { contract: HUECOS_CONTRACT, generator: GENERATOR_VERSION, manifest: manifest.framework, files };
}

// ── sb edit ─────────────────────────────────────────────────────────────

/** The body of one hueco of a generated file, or a whole file the app owns. */
export type Edit =
  | { readonly file: string; readonly hueco: string; readonly body: string }
  | { readonly file: string; readonly contents: string };

/** Why an edit was refused (stable codes: the Action and the chat branch on them). */
export type EditRefusal =
  | 'invalid_edit' // not an object with file + (hueco + body | contents)
  | 'path_not_allowed' // absolute, `..`, `.solobrand/`, `.git/`, node_modules, app.json
  | 'skeleton_is_generated' // whole contents for a generated file: only its huecos are the app's
  | 'file_missing' // a hueco edit for a file not on disk
  | 'not_generated' // a hueco edit for a file the manifest does not list as generated
  | 'broken_markers' // the file's markers are broken: no hueco is safe
  | 'unknown_hueco' // the file has no hueco by that name (or the manifest does not know it)
  | 'duplicate_edit'; // the same file (or file + hueco) twice in one batch

export interface EditIssue {
  readonly index: number;
  readonly file: string;
  readonly hueco?: string;
  readonly code: EditRefusal;
}

export interface EditResult {
  /** True when every edit was valid and guard is clean on the result: the files were written (unless dryRun). */
  readonly ok: boolean;
  readonly written: readonly string[];
  readonly issues: readonly EditIssue[];
  /** What guard finds on the edited tree (written or not). */
  readonly findings: readonly CheckFinding[];
}

const FORBIDDEN = /^(?:\.solobrand\/|\.git\/|node_modules\/)|(?:^|\/)node_modules\//;

function allowedPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.includes('\\') || path.includes('\0')) return false;
  if (path.split('/').some((p) => p === '..' || p === '.' || p === '')) return false;
  if (path === 'app.json' || FORBIDDEN.test(path)) return false;
  return true;
}

/** A FileSystem that sees `overrides` instead of the disk for those paths (guard on the edited tree). */
function overlay(fs: FileSystem, root: string, overrides: ReadonlyMap<string, string>): FileSystem {
  const full = new Map([...overrides].map(([p, c]) => [joinPath(root, p), c]));
  return {
    read: async (p) => full.get(p) ?? (await fs.read(p)),
    write: async () => {
      throw new Error('read-only overlay');
    },
    list: (d) => fs.list(d),
  };
}

function bodyLines(body: string): string[] {
  const text = body.replace(/\r\n/g, '\n').replace(/\n$/, '');
  return text === '' ? [] : text.split('\n');
}

/**
 * Applies `edits` all or nothing. Nothing is written when any edit is refused or when `guard` finds
 * anything on the edited tree; `dryRun` checks without writing.
 */
export async function applyEditsWith(fs: FileSystem, root: string, edits: readonly unknown[], pieces: readonly PieceGenerator[], options: { readonly dryRun?: boolean } = {}): Promise<EditResult> {
  const manifest = await readManifest(fs, root);
  const issues: EditIssue[] = [];
  const next = new Map<string, string>();
  const seen = new Set<string>();
  const wholeFiles = new Set<string>();
  for (const [index, raw] of edits.entries()) {
    const e = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const file = typeof e['file'] === 'string' ? e['file'] : '';
    const isHueco = typeof e['hueco'] === 'string' && typeof e['body'] === 'string' && e['contents'] === undefined;
    const isWhole = typeof e['contents'] === 'string' && e['hueco'] === undefined && e['body'] === undefined;
    if (file === '' || (!isHueco && !isWhole)) {
      issues.push({ index, file, code: 'invalid_edit' });
      continue;
    }
    if (!allowedPath(file)) {
      issues.push({ index, file, code: 'path_not_allowed' });
      continue;
    }
    const entry = manifest?.files[file];
    if (isWhole) {
      if (entry !== undefined && entry.kind === 'generated') {
        issues.push({ index, file, code: 'skeleton_is_generated' });
        continue;
      }
      if (seen.has(file) || wholeFiles.has(file) || [...seen].some((k) => k.startsWith(`${file}#`))) {
        issues.push({ index, file, code: 'duplicate_edit' });
        continue;
      }
      wholeFiles.add(file);
      seen.add(file);
      next.set(file, (e['contents'] as string).replace(/\r\n/g, '\n'));
      continue;
    }
    const name = e['hueco'] as string;
    const key = `${file}#${name}`;
    if (seen.has(key) || wholeFiles.has(file)) {
      issues.push({ index, file, hueco: name, code: 'duplicate_edit' });
      continue;
    }
    seen.add(key);
    if (entry === undefined || entry.kind !== 'generated') {
      issues.push({ index, file, hueco: name, code: 'not_generated' });
      continue;
    }
    const current = next.get(file) ?? (await fs.read(joinPath(root, file)));
    if (current === null) {
      issues.push({ index, file, hueco: name, code: 'file_missing' });
      continue;
    }
    const scan = scanHuecos(current);
    if (scan.problems.length > 0) {
      issues.push({ index, file, hueco: name, code: 'broken_markers' });
      continue;
    }
    if (!entry.huecos.includes(name) || !scan.huecos.some((h) => h.name === name)) {
      issues.push({ index, file, hueco: name, code: 'unknown_hueco' });
      continue;
    }
    const lines = bodyLines(e['body'] as string);
    next.set(file, mapHuecos(current, (n) => (n === name ? lines : undefined)));
  }
  if (issues.length > 0) return { ok: false, written: [], issues, findings: [] };
  const findings = manifest === null ? [] : await guardWith(overlay(fs, root, next), root, pieces);
  if (findings.length > 0 || options.dryRun === true) return { ok: findings.length === 0, written: [], issues, findings };
  const written: string[] = [];
  for (const [file, contents] of next) {
    await fs.write(joinPath(root, file), contents);
    written.push(file);
  }
  return { ok: true, written, issues, findings };
}

/** The manifest path, so callers can say why `files` is empty. */
export const HUECOS_MANIFEST = MANIFEST_PATH;

export async function applyEdits(fs: FileSystem, root: string, edits: readonly unknown[], options: { readonly dryRun?: boolean } = {}): Promise<EditResult> {
  return applyEditsWith(fs, root, edits, await registeredPieces(), options);
}
