import { MANIFEST_PATH, type AppSpec, type FileSystem, type Finding, type FindingKind, type Manifest } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { parseManifest } from '../manifest/manifest.js';
import { renderMessage, type GeneratorMessageKey } from '../spec/messages.js';
import { duplicateJsonKeys, parseSpec, validateSpec, type SpecIssue } from '../spec/parse.js';

export const SPEC_PATH = 'app.json';

/** A Finding plus its translation key and params (the `message` is the English rendering). */
export interface CheckFinding extends Finding {
  readonly messageKey: GeneratorMessageKey;
  readonly params: Readonly<Record<string, string | number>>;
}

export function finding(kind: FindingKind, path: string, key: GeneratorMessageKey, params: Record<string, string | number> = {}, line?: number): CheckFinding {
  const base = { kind, path, messageKey: key, params, message: renderMessage(key, params) };
  return line === undefined ? base : { ...base, line };
}

export function readManifest(fs: FileSystem, root: string): Promise<Manifest | null> {
  return fs.read(joinPath(root, MANIFEST_PATH)).then(parseManifest);
}

export type SpecRead = { readonly ok: true; readonly spec: AppSpec } | { readonly ok: false; readonly findings: CheckFinding[] };

/** Line of a JSON path's key in the app.json text (best effort: the last segment's first `"key":`). */
function lineOf(text: string, issue: SpecIssue): number | undefined {
  const last = issue.path.split('.').pop()?.replace(/\[\d+\]$/, '');
  if (!last || last === '$') return undefined;
  const idx = text.indexOf(`"${last}"`);
  return idx === -1 ? undefined : text.slice(0, idx).split('\n').length;
}

/**
 * The actions the app's plugins declare (`plugins/<id>/plugin.json` → `actions`, id → its `who`), for
 * app.json's `undone_by`. A plugin.json that cannot be read adds nothing: the plugin checks report it.
 */
export async function pluginActionIds(fs: FileSystem, root: string): Promise<Map<string, unknown>> {
  const out = new Map<string, unknown>();
  for (const path of (await listFiles(fs, root, 'plugins')).filter((p) => /^plugins\/[^/]+\/plugin\.json$/.test(p))) {
    try {
      const parsed: unknown = JSON.parse((await fs.read(joinPath(root, path))) ?? 'null');
      const actions = typeof parsed === 'object' && parsed !== null ? (parsed as { actions?: unknown }).actions : undefined;
      if (typeof actions === 'object' && actions !== null && !Array.isArray(actions)) {
        for (const [id, decl] of Object.entries(actions as Record<string, unknown>)) out.set(id, typeof decl === 'object' && decl !== null ? (decl as { who?: unknown }).who : undefined);
      }
    } catch {
      // unreadable: no ids from it
    }
  }
  return out;
}

export async function readSpec(fs: FileSystem, root: string): Promise<SpecRead> {
  const text = await fs.read(joinPath(root, SPEC_PATH));
  if (text === null) return { ok: false, findings: [finding('missing_file', SPEC_PATH, 'generator.finding.missing_file')] };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, findings: [finding('spec_invalid', SPEC_PATH, 'generator.spec.not_json')] };
  }
  // A key written twice: JSON.parse keeps the last one in silence (a merge that left two `actions` blocks, P6).
  const repeated = duplicateJsonKeys(text);
  if (repeated.length > 0) return { ok: false, findings: repeated.map((key) => finding('spec_invalid', SPEC_PATH, 'generator.spec.duplicate_key', { key })) };
  const pluginActions = await pluginActionIds(fs, root);
  const issues = validateSpec(json, { pluginActions });
  if (issues.length > 0) {
    return {
      ok: false,
      findings: issues.map((i) => {
        const f = finding('spec_invalid', SPEC_PATH, i.key, { ...i.params, path: i.path }, lineOf(text, i));
        return { ...f, message: i.message };
      }),
    };
  }
  const parsed = parseSpec(json, { pluginActions });
  if (!parsed.ok) return { ok: false, findings: [finding('spec_invalid', SPEC_PATH, 'generator.spec_invalid', { count: 1 })] };
  return { ok: true, spec: parsed.value };
}

/** 1-based first line where two texts differ (`undefined` when equal). */
export function firstDifference(a: string, b: string): number | undefined {
  if (a === b) return undefined;
  const x = a.split('\n');
  const y = b.split('\n');
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return i + 1;
  return n;
}

export function sortFindings<T extends Finding>(list: T[]): T[] {
  return list.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : (a.line ?? 0) - (b.line ?? 0) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)));
}
