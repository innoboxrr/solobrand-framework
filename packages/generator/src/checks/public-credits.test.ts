/** P24-331: `sb verify` always lists what a visitor may spend, and app.json cannot declare it. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { AppSpec, Manifest } from '../contracts.js';
import { MANIFEST_PATH } from '../contracts.js';
import { memoryFileSystem } from '../engine/fs.js';
import { composeAppPlugins, generate } from '../engine/index.js';
import { parseManifest } from '../manifest/manifest.js';
import { parseSpec } from '../spec/parse.js';
import { verify } from './checks.js';
import { actionsBaselineFor } from './semantic.js';

// A plugin with `public_credits` asks for the release that knows it: until this repo is on it, say it is.
vi.mock('../manifest/version.js', async (original) => {
  const { GENERATOR_VERSION } = await original<typeof import('../manifest/version.js')>();
  return { GENERATOR_VERSION: GENERATOR_VERSION === '0.2.18' ? '0.2.19' : GENERATOR_VERSION };
});

const template = (path: string): string => readFileSync(new URL(`../../../../templates/app/${path}`, import.meta.url), 'utf8');
const spec = JSON.parse(readFileSync(new URL('../../fixtures/bookings.app.json', import.meta.url), 'utf8')) as AppSpec;
const ID = 'acme.commerce.finder';
const JSON_PATH = `plugins/${ID}/plugin.json`;
const CODE_PATH = `plugins/${ID}/app/index.ts`;
const find = {
  label: { es: 'Buscar', en: 'Find' }, kind: 'read', input: { q: 'string|max:80' }, output: { reply: 'string' }, who: { public: true }, risk: 'safe', undone_by: 'nothing',
  credits: 'metered', services: ['ai.search'], surfaces: ['ui'], route: 'POST /api/public/finder', middleware: ['limit:find'], public_credits: { daily: 120, per_run: 4 },
};
const manifest = JSON.stringify({
  id: ID, version: '1.0.0', name: { es: ID, en: ID }, description: { es: ID, en: ID }, publisher: 'acme', targets: { '*': '*' }, framework: '^0.2.19',
  services: ['ai.search'], limits: { find: [{ max: 10, perSeconds: 60 }] }, actions: { 'finder.find_things': find },
});
const code = "import { defineAppPlugin, pluginAction } from '@solobrand/plugins';\nexport default defineAppPlugin({ actions: { 'finder.find_things': pluginAction({ paid: () => null, handle: () => ({ reply: '' }) }) } });\n";

async function app(files: Record<string, string>) {
  const fs = memoryFileSystem();
  fs.files.set('app.json', JSON.stringify(spec));
  fs.files.set('app/kernel.ts', template('app/kernel.ts'));
  fs.files.set('src/worker.ts', template('src/worker.ts'));
  await generate(spec, fs, { root: '' });
  for (const [path, text] of Object.entries(files)) fs.files.set(path, text);
  await composeAppPlugins(spec, fs, { root: '' });
  return fs;
}

describe('sb verify and public_credits', () => {
  it('lists the action with its caps, with and without --strict, and blocks nothing', async () => {
    const fs = await app({ [JSON_PATH]: manifest, [CODE_PATH]: code });
    for (const strict of [true, false]) {
      const found = await verify(fs, '', { strict });
      expect(found.map((f) => [f.path, f.messageKey, f.advisory])).toEqual([[JSON_PATH, 'generator.finding.plugin_public_credits', true]]);
      for (const part of ['finder.find_things', 'POST /api/public/finder', 'ai.search', '120', '4']) expect(found[0]?.message).toContain(part);
    }
    expect(await actionsBaselineFor(fs, '', spec, parseManifest(fs.files.get(MANIFEST_PATH) ?? null) as Manifest)).toEqual({ routes: [], dynamic: [] });
  });

  it('lists a migration that keeps it on in a store that had it', async () => {
    const path = `plugins/${ID}/migrations/index.ts`;
    const fs = await app({ [JSON_PATH]: manifest, [CODE_PATH]: code, [path]: "import { continuePublicCredits } from '@solobrand/plugins';\nexport const migrations = [];\nvoid continuePublicCredits;\n" });
    for (const strict of [true, false]) expect((await verify(fs, '', { strict })).map((f) => [f.path, f.messageKey, f.advisory])).toContainEqual([path, 'generator.finding.plugin_public_credits_continues', true]);
    expect((await actionsBaselineFor(fs, '', spec, parseManifest(fs.files.get(MANIFEST_PATH) ?? null) as Manifest)).dynamic).toEqual([]);
  });

  it('app.json cannot declare it: it has no administration to turn it on', () => {
    const r = parseSpec({ ...spec, actions: { 'finder.find_things': { ...find, middleware: ['limit:find'] } } });
    expect(r.ok ? [] : Object.entries(r.error.errors ?? {})).toContainEqual(['actions.finder.find_things.public_credits', ['generator.spec.action_public_credits']]);
  });
});
