/**
 * verify · guard · audit · fix. Each returns Findings with root-relative paths
 * and, where it can tell, the 1-based line.
 */
import { MANIFEST_PATH, type FileSystem, type PieceGenerator } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { collectFiles, generateWith, planFiles, withAppPlugins } from '../engine/generate.js';
import { scanHuecos } from '../engine/huecos.js';
import { skeletonHash, specHash } from '../manifest/manifest.js';
import { registeredPieces } from '../pieces/registry.js';
import { lintHuecos } from './lint.js';
import { checkOutbox } from './outbox.js';
import { checkPageSecurity } from './page-security.js';
import { checkSchemaIdentifiers } from './schema-english.js';
import { checkSemantics } from './semantic.js';
import { unscopedActions } from '../spec/scopes.js';
import { baseHash, basePath, mergePath } from '../ownership/ownership.js';
import { finding, firstDifference, readManifest, readSpec, sortFindings, SPEC_PATH, type CheckFinding } from './support.js';

/**
 * verify: every file the manifest lists exists, the manifest matches app.json (else `stale`), and
 * the app's final database schema is English (`spanish_identifier`, see schema-english.ts).
 */
/** `strict` (SoloBrand's push check, `sb verify --strict`): the semantic checks judge every file of app/. */
export interface VerifyOptions {
  readonly strict?: boolean;
}

export async function verifyWith(fs: FileSystem, root: string, pieces: readonly PieceGenerator[], options: VerifyOptions = {}): Promise<CheckFinding[]> {
  const out: CheckFinding[] = [];
  const manifest = await readManifest(fs, root);
  if (!manifest) return [finding('missing_file', MANIFEST_PATH, 'generator.finding.missing_manifest')];

  for (const [path, entry] of Object.entries(manifest.files)) {
    const text = await fs.read(joinPath(root, path));
    if (text === null) out.push(finding('missing_file', path, 'generator.finding.missing_file'));
    // AUD-42: a hueco that escapes its method or reaches the class is reported by verify too.
    else if (entry.kind === 'generated') out.push(...lintHuecos(path, scanHuecos(text).huecos));
  }

  out.push(...(await checkSchemaIdentifiers(fs, root)));
  out.push(...(await checkPageSecurity(fs, root)));
  out.push(...(await checkOutbox(fs, root)));

  const spec = await readSpec(fs, root);
  if (!spec.ok) return sortFindings([...out, ...spec.findings]);

  if ((await specHash(spec.spec)) !== manifest.spec) out.push(finding('stale', SPEC_PATH, 'generator.finding.stale'));
  out.push(...(await checkSemantics(fs, root, spec.spec, manifest, { ...options, generated: collectFiles(spec.spec, await withAppPlugins(fs, root, pieces, manifest)) })));
  // The app's MCP is mounted and these could be on it, but no assistant can see them (P26-22-F2). Advisory.
  if (/\bappMcp\s*\(/.test((await fs.read(joinPath(root, 'app/routes/solobrand.ts'))) ?? '')) {
    const hidden = unscopedActions(spec.spec);
    if (hidden.length > 0) out.push({ ...finding('action_without_scope', SPEC_PATH, 'generator.finding.action_without_scope', { count: hidden.length, example: hidden[0] ?? '' }), advisory: true });
  }
  const files = collectFiles(spec.spec, await withAppPlugins(fs, root, pieces, manifest));
  const produced = new Set<string>();
  for (const f of files) {
    produced.add(f.path);
    const entry = manifest.files[f.path];
    if (!entry) out.push(finding('stale', f.path, 'generator.finding.not_generated'));
    else if (entry.kind === 'adopted') {
      // An adopted file is the app's (P24-180). The manifest must still tell the truth: only a
      // generated file is adopted, and its base is the framework's text the entry records.
      const base = await fs.read(joinPath(root, basePath(f.path)));
      if (f.kind !== 'generated' || base === null || (await baseHash(base)) !== entry.base || (await skeletonHash(base)) !== entry.hash) {
        out.push(finding('manifest_mismatch', f.path, 'generator.finding.manifest_mismatch', { kind: entry.kind }));
      } else if ((await fs.read(joinPath(root, mergePath(f.path)))) !== null) {
        out.push(finding('merge_pending', f.path, 'generator.finding.merge_pending', { merge: mergePath(f.path), path: f.path }));
      } else if (entry.hash !== (await skeletonHash(f.contents))) out.push(finding('stale', f.path, 'generator.finding.stale'));
    } else if (entry.kind !== f.kind) {
      // A generated file listed as `once` would escape guard without being adopted.
      out.push(finding('manifest_mismatch', f.path, 'generator.finding.manifest_mismatch', { kind: entry.kind }));
    } else if (f.kind === 'generated' && entry.hash !== (await skeletonHash(f.contents))) out.push(finding('stale', f.path, 'generator.finding.stale'));
  }
  for (const path of Object.keys(manifest.files)) if (!produced.has(path)) out.push(finding('stale', path, 'generator.finding.obsolete'));
  // An action's code set aside because app.json no longer declares it (P6, 7.28: a merge that dropped a block
  // of actions leaves the app green and the routes gone). Restore the declaration, or delete the orphan.
  for (const path of await listFiles(fs, root, '.solobrand/orphans/app/actions')) {
    if (path.endsWith('.txt')) out.push(finding('stale', path, 'generator.finding.orphaned_action'));
  }
  return sortFindings(out);
}

/** guard: no generated file was edited outside its huecos (code inside huecos is free). */
export async function guardWith(fs: FileSystem, root: string, pieces: readonly PieceGenerator[]): Promise<CheckFinding[]> {
  const manifest = await readManifest(fs, root);
  if (!manifest) return [finding('missing_file', MANIFEST_PATH, 'generator.finding.missing_manifest')];

  // When app.json still matches the manifest, the expected bytes are known and the exact line can be named.
  const spec = await readSpec(fs, root);
  const expected = new Map<string, string>();
  if (spec.ok && (await specHash(spec.spec)) === manifest.spec) {
    const files = collectFiles(spec.spec, await withAppPlugins(fs, root, pieces, manifest)).filter((f) => f.kind === 'generated' && manifest.files[f.path] !== undefined);
    for (const p of await planFiles(files, fs, root)) if (p.contents !== null) expected.set(p.file.path, p.contents);
  }

  const out: CheckFinding[] = [];
  for (const [path, entry] of Object.entries(manifest.files)) {
    if (entry.kind !== 'generated') continue;
    const current = await fs.read(joinPath(root, path));
    if (current === null) continue; // verify reports it
    const scan = scanHuecos(current);
    for (const p of scan.problems) out.push(finding('edited_outside_hueco', path, 'generator.finding.broken_hueco', {}, p.line));
    out.push(...lintHuecos(path, scan.huecos));
    for (const h of scan.huecos) {
      if (!entry.huecos.includes(h.name)) out.push(finding('unknown_hueco', path, 'generator.finding.unknown_hueco', { name: h.name }, h.line));
    }
    if (scan.problems.length > 0) continue;
    if ((await skeletonHash(current)) !== entry.hash) {
      const want = expected.get(path);
      const line = want === undefined ? undefined : firstDifference(current, want);
      out.push(finding('edited_outside_hueco', path, 'generator.finding.edited_outside_hueco', { line: line ?? '?' }, line));
    }
  }
  return sortFindings(out);
}

/** Folders whose files must come from app.json or say `// @a-mano`. */
export const AUDITED_DIRS: readonly { dir: string; what: string }[] = [
  { dir: 'app/routes', what: 'route' },
  { dir: 'app/http/requests', what: 'request' },
  { dir: 'app/policies', what: 'policy' },
];

export const HAND_MARK = /^[ \t]*(?:\/\/|\/\*|\*)[ \t]*@a-mano\b/m;

/** audit: a route, request or policy that is neither in the manifest nor marked `// @a-mano`. */
export async function audit(fs: FileSystem, root: string): Promise<CheckFinding[]> {
  const manifest = await readManifest(fs, root);
  const listed = new Set(Object.keys(manifest?.files ?? {}));
  const out: CheckFinding[] = [];
  for (const { dir, what } of AUDITED_DIRS) {
    for (const path of await listFiles(fs, root, dir)) {
      if (listed.has(path) || !/\.(ts|tsx|js|mjs)$/.test(path) || /\.test\.(ts|tsx|js)$/.test(path)) continue;
      const text = await fs.read(joinPath(root, path));
      if (text === null || HAND_MARK.test(text)) continue;
      out.push(finding('hand_rolled_without_mark', path, 'generator.finding.hand_rolled_without_mark', { what }, 1));
    }
  }
  return sortFindings(out);
}

export interface FixReport {
  /** What guard found before the fix. */
  readonly fixed: readonly CheckFinding[];
  /** What guard still finds after it (empty when app.json is valid). */
  readonly remaining: readonly CheckFinding[];
  readonly written: readonly string[];
}

/**
 * fix: puts every generated skeleton back from app.json, keeping the code in
 * huecos (an unknown or broken hueco goes to .solobrand/orphans, never lost).
 */
export async function fixWith(fs: FileSystem, root: string, pieces: readonly PieceGenerator[]): Promise<FixReport> {
  const before = await guardWith(fs, root, pieces);
  const spec = await readSpec(fs, root);
  if (!spec.ok) return { fixed: [], remaining: [...before, ...spec.findings], written: [] };
  if (before.length === 0) return { fixed: [], remaining: [], written: [] };
  // fix exists to put skeletons back: an edited one is kept whole in orphans first (AUD-41), never refused.
  const report = await generateWith(spec.spec, fs, { root, force: true }, pieces);
  return { fixed: before, remaining: await guardWith(fs, root, pieces), written: report.written };
}

export async function verify(fs: FileSystem, root: string, options: VerifyOptions = {}): Promise<CheckFinding[]> {
  return verifyWith(fs, root, await registeredPieces(), options);
}

export async function guard(fs: FileSystem, root: string): Promise<CheckFinding[]> {
  return guardWith(fs, root, await registeredPieces());
}

export async function fix(fs: FileSystem, root: string): Promise<FixReport> {
  return fixWith(fs, root, await registeredPieces());
}
