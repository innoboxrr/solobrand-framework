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

/** Reads every `*.md` under the given dirs. Earlier dirs win on (id, locale). */
export async function loadKnowledge(dirs: readonly string[] = defaultKnowledgeDirs()): Promise<KnowledgeEntry[]> {
  const fs = nodeFileSystem();
  const seen = new Map<string, KnowledgeEntry>();
  for (const dir of dirs) {
    for (const rel of await fs.list(dir)) {
      if (!/\.md$/i.test(rel)) continue;
      const entry = parseEntry(rel, await readFile(join(dir, rel), 'utf8'));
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
