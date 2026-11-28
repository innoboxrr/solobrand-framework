/**
 * The knowledge the MCP serves: the Markdown of the docs site (`docs/`, copied
 * into `knowledge/docs/` at build time) plus the seed recipes this package
 * ships (`knowledge/seed/`). A docs entry wins over a seed entry with the same
 * id and locale, so the MCP and the docs never disagree once docs land.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KnowledgeEntry } from './index.js';
import { nodeFileSystem } from './node-fs.js';

export type Locale = KnowledgeEntry['locale'];
export const LOCALES: readonly Locale[] = ['es', 'en'];

/** This package's root (works from `src/` in tests and from `dist/` once built). */
export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Where knowledge is read from, in priority order. Inside the framework
 * monorepo the live `docs/` is read (so edits show without a build); once
 * installed, the copy in `knowledge/docs/`. The seed always comes last.
 */
export function defaultKnowledgeDirs(root: string = PACKAGE_ROOT): string[] {
  const repo = join(root, '..', '..');
  const inRepo = existsSync(join(repo, 'packages', 'mcp', 'package.json')) && existsSync(join(repo, 'docs'));
  return [inRepo ? join(repo, 'docs') : join(root, 'knowledge', 'docs'), join(root, 'knowledge', 'seed')];
}

interface FrontMatter {
  readonly fields: Record<string, string>;
  readonly body: string;
}

/** A minimal `---` front matter reader: `key: value` lines, `[a, b]` lists. */
export function splitFrontMatter(text: string): FrontMatter {
  const normalized = text.replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!m) return { fields: {}, body: normalized };
  const fields: Record<string, string> = {};
  for (const line of (m[1] as string).split('\n')) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) fields[(kv[1] as string).toLowerCase()] = (kv[2] as string).trim().replace(/^["']|["']$/g, '');
  }
  return { fields, body: normalized.slice(m[0].length) };
}

function parseList(value: string | undefined): string[] {
  if (value === undefined || value === '') return [];
  return value
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((t) => t.trim().replace(/^["']|["']$/g, ''))
    .filter((t) => t !== '');
}

function isLocale(value: string | undefined): value is Locale {
  return value === 'es' || value === 'en';
}

/**
 * Turns one Markdown file into an entry. `relPath` is POSIX and relative to
 * the knowledge dir. The locale comes from front matter, then a `.es.md` /
 * `.en.md` suffix, then an `es/` or `en/` path segment, else Spanish (the
 * framework's first language). The id drops the extension and the locale.
 */
export function parseEntry(relPath: string, text: string): KnowledgeEntry {
  const { fields, body } = splitFrontMatter(text);
  let segments = relPath.replace(/\.md$/i, '').split('/');
  let locale: Locale = 'es';
  const last = segments[segments.length - 1] as string;
  const suffix = /\.(es|en)$/.exec(last);
  if (suffix) {
    locale = suffix[1] as Locale;
    segments[segments.length - 1] = last.slice(0, -3);
  } else {
    const seg = segments.find((s) => isLocale(s));
    if (seg !== undefined) locale = seg;
  }
  segments = segments.filter((s) => !isLocale(s));
  if (isLocale(fields.locale)) locale = fields.locale;
  const id = fields.id ?? segments.join('/');
  const heading = /^#\s+(.+)$/m.exec(body);
  const title = fields.title ?? (heading ? (heading[1] as string).trim() : (segments[segments.length - 1] ?? id));
  const tags = parseList(fields.tags);
  return { id, title, locale, body: body.trim(), tags };
}

/** Files that are about the docs, not the framework. */
const SKIPPED_FILES = /(^|\/)(STRUCTURE\.md|CHANGELOG\.md)$|(^|\/)\.vitepress\//i;

/** Pages written as one page of `##` sections, served one section per entry. */
export const SECTIONED_PAGES: ReadonlySet<string> = new Set(['recipes', 'pitfalls', 'recetas', 'trampas']);

interface Section {
  readonly heading: string;
  readonly body: string;
}

/** Cleans a heading for a title: no VitePress badges or anchors. */
function cleanHeading(text: string): string {
  return text
    .replace(/<Badge\b[^>]*\/?>(?:<\/Badge>)?/g, '')
    .replace(/\s*\{#[^}]*\}\s*$/, '')
    .trim();
}

/** The `## ` sections of a Markdown body (headings inside code fences don't count). */
export function splitSections(body: string): Section[] {
  const out: { heading: string; lines: string[] }[] = [];
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (f) fence = fence === null ? (f[1] as string).slice(0, 3) : line.trim().startsWith(fence) ? null : fence;
    const h = fence === null ? /^##\s+(.+)$/.exec(line) : null;
    if (h) out.push({ heading: cleanHeading(h[1] as string), lines: [line] });
    else out[out.length - 1]?.lines.push(line);
  }
  return out.map((s) => ({ heading: s.heading, body: s.lines.join('\n').trim() }));
}

function slugOf(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Replaces each sectioned page by one entry per `##` section, id
 * `<page>/<slug>`. Both locales keep the same headings in the same order
 * (docs/STRUCTURE.md), so section i takes its slug from the English heading
 * when there is one: `recipes/rate-limit-a-route` in es and en alike.
 */
export function expandSections(entries: readonly KnowledgeEntry[]): KnowledgeEntry[] {
  const out: KnowledgeEntry[] = [];
  for (const entry of entries) {
    const page = entry.id.split('/').pop() as string;
    if (!SECTIONED_PAGES.has(page)) {
      out.push(entry);
      continue;
    }
    const en = entries.find((e) => e.id === entry.id && e.locale === 'en');
    const enHeadings = en ? splitSections(en.body).map((s) => s.heading) : [];
    splitSections(entry.body).forEach((section, i) => {
      const slug = slugOf(enHeadings[i] ?? section.heading) || String(i + 1);
      out.push({ id: `${entry.id}/${slug}`, title: section.heading, locale: entry.locale, body: section.body, tags: entry.tags });
    });
  }
  return out;
}

/** Reads every `*.md` under the given dirs. Earlier dirs win on (id, locale). */
export async function loadKnowledge(dirs: readonly string[] = defaultKnowledgeDirs()): Promise<KnowledgeEntry[]> {
  const fs = nodeFileSystem();
  const seen = new Map<string, KnowledgeEntry>();
  for (const dir of dirs) {
    const fromDir: KnowledgeEntry[] = [];
    for (const rel of await fs.list(dir)) {
      if (!/\.md$/i.test(rel) || SKIPPED_FILES.test(rel)) continue;
      fromDir.push(parseEntry(rel, await readFile(join(dir, rel), 'utf8')));
    }
    for (const entry of expandSections(fromDir)) {
      const key = `${entry.locale}:${entry.id}`;
      if (!seen.has(key)) seen.set(key, entry);
    }
  }
  return [...seen.values()].sort((a, b) => (a.id === b.id ? (a.locale < b.locale ? -1 : 1) : a.id < b.id ? -1 : 1));
}

/** Entries in `locale`, plus those only available in the other locale. */
export function inLocale(entries: readonly KnowledgeEntry[], locale: Locale): KnowledgeEntry[] {
  const preferred = entries.filter((e) => e.locale === locale);
  const have = new Set(preferred.map((e) => e.id));
  return [...preferred, ...entries.filter((e) => e.locale !== locale && !have.has(e.id))];
}
