import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultKnowledgeDirs, expandSections, inLocale, loadKnowledge, PACKAGE_ROOT, parseEntry, splitFrontMatter, splitSections } from './knowledge.js';

function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'sb-mcp-'));
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
  return dir;
}

describe('splitFrontMatter', () => {
  it('reads key: value lines and strips quotes, BOM and CRLF', () => {
    const r = splitFrontMatter('﻿---\r\ntitle: "Hola"\r\nTags: [a, b]\r\nnot a field\r\n---\r\n# Body\r\n');
    expect(r.fields).toEqual({ title: 'Hola', tags: '[a, b]' });
    expect(r.body).toBe('# Body\n');
  });

  it('returns the whole text when there is no front matter', () => {
    expect(splitFrontMatter('# Only body')).toEqual({ fields: {}, body: '# Only body' });
  });
});

describe('parseEntry', () => {
  it('takes the locale from a .en.md suffix and the title from the first heading', () => {
    expect(parseEntry('recipes/x.en.md', '# Title X\n\nbody')).toEqual({ id: 'recipes/x', title: 'Title X', locale: 'en', body: '# Title X\n\nbody', tags: [] });
  });

  it('takes the locale from an es/ or en/ segment, defaults to es, and front matter wins', () => {
    expect(parseEntry('en/guide/a.md', 'text').locale).toBe('en');
    expect(parseEntry('en/guide/a.md', 'text').id).toBe('guide/a');
    expect(parseEntry('guide/a.md', 'text')).toMatchObject({ locale: 'es', title: 'a' });
    const fm = parseEntry('a.md', "---\nlocale: en\nid: custom/id\ntitle: T\ntags: ['x', \"y\", ]\n---\nbody");
    expect(fm).toMatchObject({ id: 'custom/id', title: 'T', locale: 'en', tags: ['x', 'y'], body: 'body' });
    expect(parseEntry('a.md', '---\nlocale: fr\ntags:\n---\nb').locale).toBe('es');
  });
});

describe('loadKnowledge', () => {
  it('reads only Markdown, earlier dirs win on (id, locale), sorted by id then locale', async () => {
    const docs = tree({ 'recipes/a.en.md': '# From docs', 'notes.txt': 'skip' });
    const seed = tree({ 'recipes/a.en.md': '# From seed', 'recipes/a.es.md': '# Semilla', 'b.md': '# B' });
    const all = await loadKnowledge([docs, seed, join(docs, 'missing')]);
    expect(all.map((e) => `${e.id}:${e.locale}:${e.title}`)).toEqual(['b:es:B', 'recipes/a:en:From docs', 'recipes/a:es:Semilla']);
  });

  it('the shipped seed has every recipe and pitfall in both locales', async () => {
    const seed = await loadKnowledge([join(PACKAGE_ROOT, 'knowledge', 'seed')]);
    const ids = new Set(seed.map((e) => e.id));
    expect(ids.size).toBeGreaterThanOrEqual(7);
    for (const id of ids) expect(seed.filter((e) => e.id === id).map((e) => e.locale).sort()).toEqual(['en', 'es']);
  });

  it('loads with the default dirs', async () => {
    expect((await loadKnowledge()).length).toBeGreaterThan(0);
  });
});

describe('defaultKnowledgeDirs', () => {
  it('inside the monorepo reads the live docs/, installed it reads the copy; the seed is last', () => {
    expect(defaultKnowledgeDirs()).toEqual([join(PACKAGE_ROOT, '..', '..', 'docs'), join(PACKAGE_ROOT, 'knowledge', 'seed')]);
    const installed = tree({ 'node_modules/@solobrand/mcp/package.json': '{}', 'node_modules/docs/x.md': '' });
    const root = join(installed, 'node_modules', '@solobrand', 'mcp');
    expect(defaultKnowledgeDirs(root)).toEqual([join(root, 'knowledge', 'docs'), join(root, 'knowledge', 'seed')]);
  });
});

describe('inLocale', () => {
  it('keeps the asked locale and fills in pages that exist only in the other', () => {
    const e = (id: string, locale: 'es' | 'en') => ({ id, locale, title: id, body: '', tags: [] });
    expect(inLocale([e('a', 'es'), e('a', 'en'), e('b', 'en')], 'es').map((x) => `${x.id}:${x.locale}`)).toEqual(['a:es', 'b:en']);
  });
});

describe('sectioned pages (docs/<locale>/recipes.md, pitfalls.md)', () => {
  const es = '# Recetas\n\nIntro.\n\n## Limitar una ruta <Badge type="warning" text="x" />\n\nUsa throttle.\n\n```bash\n## not a heading\n```\n\n## Otra {#otra}\n\nDos.';
  const en = '# Recipes\n\n## Rate-limit a route\n\nUse throttle.\n\n## Another\n\nTwo.';

  it('splitSections skips the intro and headings inside code fences, and cleans badges and anchors', () => {
    const s = splitSections(es);
    expect(s.map((x) => x.heading)).toEqual(['Limitar una ruta', 'Otra']);
    expect(s[0]?.body).toContain('## not a heading');
    expect(splitSections('~~~\n## no\n~~~\n## Yes\nok')).toEqual([{ heading: 'Yes', body: '## Yes\nok' }]);
  });

  it('expandSections gives one entry per section, ids from the English heading in both locales', () => {
    const entries = expandSections([
      { id: 'recipes', title: 'Recetas', locale: 'es', body: es, tags: [] },
      { id: 'recipes', title: 'Recipes', locale: 'en', body: en, tags: [] },
      { id: 'routing', title: 'Rutas', locale: 'es', body: '## A', tags: [] },
      { id: 'pitfalls', title: 'T', locale: 'es', body: '## ¡¡!!\nx', tags: [] },
    ]);
    expect(entries.map((e) => `${e.id}:${e.locale}:${e.title}`)).toEqual([
      'recipes/rate-limit-a-route:es:Limitar una ruta',
      'recipes/another:es:Otra',
      'recipes/rate-limit-a-route:en:Rate-limit a route',
      'recipes/another:en:Another',
      'routing:es:Rutas',
      'pitfalls/1:es:¡¡!!',
    ]);
  });

  it('loadKnowledge expands them and skips STRUCTURE.md and .vitepress', async () => {
    const docs = tree({ 'es/recipes.md': es, 'STRUCTURE.md': '# meta', '.vitepress/theme/x.md': '# theme' });
    const all = await loadKnowledge([docs]);
    expect(all.map((e) => e.id)).toEqual(['recipes/limitar-una-ruta', 'recipes/otra']);
  });
});
