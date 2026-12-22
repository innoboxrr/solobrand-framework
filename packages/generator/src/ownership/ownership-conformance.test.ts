/**
 * The conformance vectors of file ownership (P24-180): `conformance/ownership.json`, published with
 * @solobrand/generator, so the Studio (PHP) reads protected paths and file states exactly as the
 * framework does, without keeping its own list. This test computes every vector and fails if the
 * file drifts; `UPDATE_CONFORMANCE=1 npx vitest run …` rewrites it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ManifestEntry } from '../contracts.js';
import { parseManifest, skeletonHash } from '../manifest/manifest.js';
import { BASE_DIR, MERGES_DIR, OWNERSHIP_CONTRACT, PROTECTED_EXCEPT, PROTECTED_PATHS, baseHash, basePath, mergePath, ownershipState, protectedPattern } from './ownership.js';

const FILE = fileURLToPath(new URL('../../conformance/ownership.json', import.meta.url));

const PATHS: readonly string[] = [
  '.github/workflows/solobrand-build.yml',
  '.github/CODEOWNERS',
  'docs/.github/x.yml',
  '.solobrand/manifest.json',
  '.solobrand/base/app/routes/index.ts',
  'src/worker.ts',
  'web/src/worker.ts',
  '.dev.vars',
  '.dev.vars.production',
  '.dev.vars.example',
  'config/.dev.vars.example',
  'config/.env.local',
  '.env',
  'keys/server.pem',
  'server.pem.txt',
  'app/routes/index.ts',
  'wrangler.jsonc',
  'package.json',
];

const GENERATED = '// Generated\nexport const x = 1;\n// @hueco a\n// @fin-hueco\n';

async function stateCases() {
  const hash = await skeletonHash(GENERATED);
  const generated: ManifestEntry = { hash, kind: 'generated', generator: 'routes', huecos: ['a'] };
  const once: ManifestEntry = { hash, kind: 'once', generator: 'config', huecos: [] };
  const adopted: ManifestEntry = { hash, kind: 'adopted', generator: 'routes', huecos: ['a'], base: await baseHash(GENERATED) };
  return [
    { name: 'protected wins over any entry', path: 'src/worker.ts', entry: generated, current: GENERATED, merge_pending: false },
    { name: 'no manifest entry: the app’s', path: 'app/services/pricing.ts', entry: null, current: 'export {};\n', merge_pending: false },
    { name: 'once: the app’s', path: 'config/app.ts', entry: once, current: 'changed\n', merge_pending: false },
    { name: 'generated, untouched', path: 'app/routes/index.ts', entry: generated, current: GENERATED, merge_pending: false },
    { name: 'generated, code inside a hueco', path: 'app/routes/index.ts', entry: generated, current: GENERATED.replace('// @hueco a\n', '// @hueco a\nmine();\n'), merge_pending: false },
    { name: 'generated, crlf only', path: 'app/routes/index.ts', entry: generated, current: GENERATED.replace(/\n/g, '\r\n'), merge_pending: false },
    { name: 'generated, edited outside its huecos', path: 'app/routes/index.ts', entry: generated, current: GENERATED.replace('x = 1', 'x = 2'), merge_pending: false },
    { name: 'generated, missing on disk', path: 'app/routes/index.ts', entry: generated, current: null, merge_pending: false },
    { name: 'adopted', path: 'app/routes/index.ts', entry: adopted, current: 'anything\n', merge_pending: false },
    { name: 'adopted, a merge waits', path: 'app/routes/index.ts', entry: adopted, current: 'anything\n', merge_pending: true },
  ];
}

/** Manifest entries as JSON → what parseManifest makes of the whole manifest (an entry it refuses refuses the manifest). */
const ENTRIES: readonly { name: string; entry: unknown }[] = [
  { name: 'generated', entry: { hash: 'h', kind: 'generated', generator: 'routes', huecos: ['a'] } },
  { name: 'once', entry: { hash: 'h', kind: 'once', generator: 'config', huecos: [] } },
  { name: 'adopted with base', entry: { hash: 'h', kind: 'adopted', generator: 'routes', huecos: ['a'], base: 'b'.repeat(64) } },
  { name: 'adopted without base', entry: { hash: 'h', kind: 'adopted', generator: 'routes', huecos: [] } },
  { name: 'base on a generated entry is dropped', entry: { hash: 'h', kind: 'generated', generator: 'routes', huecos: [], base: 'b'.repeat(64) } },
  { name: 'unknown kind', entry: { hash: 'h', kind: 'owned', generator: 'routes', huecos: [] } },
  { name: 'non-string huecos are dropped', entry: { hash: 'h', kind: 'generated', generator: 'routes', huecos: ['a', 1] } },
];

async function expected(): Promise<string> {
  const entries = ENTRIES.map((c) => {
    const parsed = parseManifest(JSON.stringify({ version: 1, framework: '0.1.49', spec: 's', files: { 'a.ts': c.entry } }));
    return { name: c.name, entry: c.entry, accepted: parsed !== null, ...(parsed === null ? {} : { reads_as: parsed.files['a.ts'] }) };
  });
  const states = [];
  for (const c of await stateCases()) states.push({ ...c, state: await ownershipState(c.path, c.entry ?? undefined, c.current, c.merge_pending) });
  const doc = {
    contract: OWNERSHIP_CONTRACT,
    about:
      'Who owns each file of a SoloBrand app (@solobrand/generator). `protected`: patterns of paths an app never changes; a pattern with a "/" matches the whole repository-relative POSIX path, one without matches the file name at any depth; "**/" is any number of leading segments (and "/**" anything below), "*" any characters inside one segment; case-sensitive. `except`: file names never protected, whatever pattern they match (a public example such as `.dev.vars.example`). A manifest entry (.solobrand/manifest.json) has kind generated, once or adopted; an adopted entry also has `base`, the sha256 hex of the framework\'s last text (LF) kept at base_dir/<path>, and a merge that waits for the person is at merges_dir/<path>. `state`: protected if the path is protected; else app with no entry or kind once; else adopted (merge_pending when its merge file exists); else generated when the skeleton hash of the file (huecos@1, CRLF read as LF) equals the entry hash or the file is missing, edited otherwise. `manifest_entries`: an entry as JSON, whether the manifest that holds it is accepted (one refused entry refuses the whole manifest) and how it reads. The Studio uses this as a warning; `sb guard` and SoloBrand\'s push check are the authority.',
    protected: PROTECTED_PATHS,
    except: PROTECTED_EXCEPT,
    base_dir: BASE_DIR,
    merges_dir: MERGES_DIR,
    paths: PATHS.map((path) => ({ path, protected: protectedPattern(path) })),
    locations: ['app/routes/index.ts'].map((path) => ({ path, base: basePath(path), merge: mergePath(path) })),
    manifest_entries: entries,
    states,
  };
  return `${JSON.stringify(doc, null, 2)}\n`;
}

describe('conformance/ownership.json', () => {
  it('matches what the framework computes (UPDATE_CONFORMANCE=1 rewrites it)', async () => {
    const want = await expected();
    if (process.env['UPDATE_CONFORMANCE'] === '1') writeFileSync(FILE, want);
    expect(readFileSync(FILE, 'utf8')).toBe(want);
  });

  it('protects what the push check protects, and nothing an app edits every day', () => {
    expect(protectedPattern('.github/workflows/solobrand-build.yml')).toBe('.github/**');
    expect(protectedPattern('.solobrand/manifest.json')).toBe('.solobrand/manifest.json');
    expect(protectedPattern('src/worker.ts')).toBe('src/worker.ts');
    expect(protectedPattern('config/.env.local')).toBe('.env*');
    expect(protectedPattern('web/src/worker.ts')).toBeNull();
    expect(protectedPattern('docs/.github/x.yml')).toBeNull();
    expect(protectedPattern('app/routes/index.ts')).toBeNull();
    expect(protectedPattern('server.pem.txt')).toBeNull();
    // The template's example of the variables is public, not a secret (7.22); .dev.vars itself stays protected.
    expect(protectedPattern('.dev.vars.example')).toBeNull();
    expect(protectedPattern('.dev.vars')).toBe('.dev.vars*');
    expect(protectedPattern('.dev.vars.local')).toBe('.dev.vars*');
  });

  it('an adopted entry round-trips through the manifest; one without base is refused', async () => {
    const base = await baseHash(GENERATED);
    const text = JSON.stringify({ version: 1, framework: '0.1.47', spec: 's', files: { 'a.ts': { hash: 'h', kind: 'adopted', generator: 'g', huecos: [], base } } });
    expect(parseManifest(text)?.files['a.ts']).toEqual({ hash: 'h', kind: 'adopted', generator: 'g', huecos: [], base });
    expect(parseManifest(text.replace(`,"base":"${base}"`, ''))).toBeNull();
  });
});
