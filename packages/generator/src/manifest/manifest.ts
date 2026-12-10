/**
 * `.solobrand/manifest.json`: for each generated file, the sha256 of its
 * contents with huecos emptied, its kind, generator and hueco names; plus the
 * sha256 of app.json (canonical) and the generator version that wrote it.
 */
import type { GeneratedFile, Manifest, ManifestEntry, ManifestKind } from '../contracts.js';
import { emptyHuecos, scanHuecos, toLf } from '../engine/huecos.js';
import { canonicalJson } from '../spec/canonical.js';
import { GENERATOR_VERSION } from './version.js';

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The @solobrand/generator version that writes the manifest. */
export function generatorVersion(): string {
  return GENERATOR_VERSION;
}

/** Hash of a file's skeleton: huecos emptied, so code inside them never changes it; CRLF counts as LF (AUD-39). */
export function skeletonHash(contents: string): Promise<string> {
  return sha256(emptyHuecos(toLf(contents)));
}

/** Hash of app.json: canonical JSON, so formatting and key order do not count. */
export function specHash(spec: unknown): Promise<string> {
  return sha256(canonicalJson(spec));
}

export async function manifestEntry(file: Pick<GeneratedFile, 'contents' | 'kind' | 'generator'>): Promise<ManifestEntry> {
  return {
    hash: await skeletonHash(file.contents),
    kind: file.kind,
    generator: file.generator,
    huecos: scanHuecos(file.contents).huecos.map((h) => h.name),
  };
}

export async function buildManifest(spec: unknown, files: readonly GeneratedFile[]): Promise<Manifest> {
  const entries: [string, ManifestEntry][] = [];
  for (const f of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) entries.push([f.path, await manifestEntry(f)]);
  return { version: 1, framework: generatorVersion(), spec: await specHash(spec), files: Object.fromEntries(entries) };
}

/** Stable text: keys in a fixed order, files sorted, trailing newline. */
export function serializeManifest(m: Manifest): string {
  const files: Record<string, ManifestEntry> = {};
  for (const path of Object.keys(m.files).sort()) {
    const e = m.files[path];
    if (e) files[path] = { hash: e.hash, kind: e.kind, generator: e.generator, huecos: [...e.huecos], ...(e.kind === 'adopted' && e.base !== undefined ? { base: e.base } : {}) };
  }
  return `${JSON.stringify({ version: m.version, framework: m.framework, spec: m.spec, files }, null, 2)}\n`;
}

const KINDS: readonly ManifestKind[] = ['generated', 'once', 'adopted'];

/** Parses a manifest; `null` when missing, unreadable or not version 1. */
export function parseManifest(text: string | null): Manifest | null {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || typeof r.framework !== 'string' || typeof r.spec !== 'string' || typeof r.files !== 'object' || r.files === null) return null;
  const files: Record<string, ManifestEntry> = {};
  for (const [path, v] of Object.entries(r.files as Record<string, unknown>)) {
    if (typeof v !== 'object' || v === null) return null;
    const e = v as Record<string, unknown>;
    const kind = KINDS.find((k) => k === e.kind);
    if (typeof e.hash !== 'string' || !kind || typeof e.generator !== 'string' || !Array.isArray(e.huecos)) return null;
    if (kind === 'adopted' && typeof e.base !== 'string') return null;
    files[path] = { hash: e.hash, kind, generator: e.generator, huecos: e.huecos.filter((h): h is string => typeof h === 'string'), ...(kind === 'adopted' ? { base: e.base as string } : {}) };
  }
  return { version: 1, framework: r.framework, spec: r.spec, files };
}
