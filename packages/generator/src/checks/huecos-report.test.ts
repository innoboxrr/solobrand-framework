/** huecos@1 and sb edit (P24-121/122): the list of huecos as data, and edits applied all or nothing under guard. */
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec, type GeneratedFile, type PieceGenerator } from '../contracts.js';
import { generateWith } from '../engine/generate.js';
import { memoryFileSystem, type MemoryFileSystem } from '../engine/fs.js';
import { sha256 } from '../manifest/manifest.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { applyEditsWith, huecosReport } from './huecos-report.js';

const piece: PieceGenerator = {
  name: 'request',
  generate(_app, model): GeneratedFile[] {
    if (model === null) return [{ path: 'README.md', kind: 'once', generator: 'request', contents: '# app\n' }];
    return [
      {
        path: `app/http/requests/${model.name}.ts`,
        kind: 'generated',
        generator: 'request',
        contents: ['export class Store {', '  handle(): void {', '    // @hueco store.handle', '    // @fin-hueco', '  }', '  after(): void {', '    // @hueco store.after', '    return;', '    // @fin-hueco', '  }', '}', ''].join('\n'),
      },
    ];
  },
};
const pieces = [piece];
const spec: AppSpec = { app: 'store', models: { Product: { fields: { name: 'string' } } } };
const REQ = 'app/http/requests/Product.ts';

async function app(): Promise<MemoryFileSystem> {
  const fs = memoryFileSystem({ 'app.json': JSON.stringify(spec, null, 2) });
  await generateWith(spec, fs, { root: '' }, pieces);
  return fs;
}

describe('huecosReport (huecos@1)', () => {
  it('lists every manifest file: kind, huecos with lines and body hash, nothing edited', async () => {
    const fs = await app();
    const r = await huecosReport(fs, '');
    expect(r).toMatchObject({ contract: 'huecos@1', generator: GENERATOR_VERSION, manifest: GENERATOR_VERSION });
    expect(r.files.map((f) => [f.path, f.kind])).toEqual([['README.md', 'once'], [REQ, 'generated']]);
    const req = r.files.find((f) => f.path === REQ);
    expect(req).toMatchObject({ exists: true, problems: [], unknown: [], missing: [], edited: false });
    expect(req?.huecos).toEqual([
      { name: 'store.handle', open: 3, close: 4, lines: 0, sha256: await sha256('') },
      { name: 'store.after', open: 7, close: 9, lines: 1, sha256: await sha256('    return;') },
    ]);
  });

  it('edited skeleton, broken markers, unknown and missing huecos, a missing file; no manifest at all', async () => {
    const fs = await app();
    fs.files.set(REQ, (fs.files.get(REQ) ?? '').replace('export class Store {', 'export class Shop {'));
    expect((await huecosReport(fs, '')).files.find((f) => f.path === REQ)?.edited).toBe(true);
    fs.files.set(REQ, (fs.files.get(REQ) ?? '').replace('    // @fin-hueco\n  }\n  after', '  }\n  after').replace('store.after', 'store.extra'));
    const broken = (await huecosReport(fs, '')).files.find((f) => f.path === REQ);
    expect(broken?.problems.length).toBeGreaterThan(0);
    expect(broken?.edited).toBe(false);
    fs.files.delete('README.md');
    expect((await huecosReport(fs, '')).files.find((f) => f.path === 'README.md')).toMatchObject({ exists: false });
    const ok = await app();
    ok.files.set(REQ, (ok.files.get(REQ) ?? '').replace('store.after', 'store.later'));
    const renamed = (await huecosReport(ok, '')).files.find((f) => f.path === REQ);
    expect([renamed?.unknown, renamed?.missing]).toEqual([['store.later'], ['store.after']]);
    expect(await huecosReport(memoryFileSystem({}), '')).toMatchObject({ manifest: null, files: [] });
  });
});

describe('applyEditsWith (sb edit)', () => {
  it('writes hueco bodies and whole app-owned files together; guard stays clean', async () => {
    const fs = await app();
    const r = await applyEditsWith(fs, '', [
      { file: REQ, hueco: 'store.handle', body: '    this.save();\n' },
      { file: REQ, hueco: 'store.after', body: '' },
      { file: 'app/services/pricing.ts', contents: 'export const tax = 0.16;\r\n' },
      { file: 'README.md', contents: '# my store\n' },
    ], pieces);
    expect(r).toMatchObject({ ok: true, issues: [], findings: [] });
    expect([...r.written].sort()).toEqual(['README.md', REQ, 'app/services/pricing.ts'].sort());
    expect(fs.files.get(REQ)).toContain('    // @hueco store.handle\n    this.save();\n    // @fin-hueco');
    expect(fs.files.get(REQ)).toContain('    // @hueco store.after\n    // @fin-hueco');
    expect(fs.files.get('app/services/pricing.ts')).toBe('export const tax = 0.16;\n');
  });

  it('refuses all with stable codes, and writes nothing', async () => {
    const fs = await app();
    const before = new Map(fs.files);
    const r = await applyEditsWith(fs, '', [
      { file: REQ, hueco: 'store.handle', body: 'ok' },
      { file: REQ, contents: 'whole' },
      { file: '../etc/passwd', contents: 'x' },
      { file: MANIFEST_PATH, contents: '{}' },
      { file: 'app.json', contents: '{}' },
      { file: 'node_modules/x/index.js', contents: '' },
      { file: 'README.md', hueco: 'x', body: '' },
      { file: REQ, hueco: 'nope', body: '' },
      { file: REQ, hueco: 'store.handle', body: 'again' },
      { file: 'x.ts' },
      'nonsense',
    ], pieces);
    expect(r.ok).toBe(false);
    expect(r.written).toEqual([]);
    expect(r.issues.map((i) => i.code)).toEqual(['skeleton_is_generated', 'path_not_allowed', 'path_not_allowed', 'path_not_allowed', 'path_not_allowed', 'not_generated', 'unknown_hueco', 'duplicate_edit', 'invalid_edit', 'invalid_edit']);
    expect(fs.files).toEqual(before);
  });

  it('broken markers and a missing file are refused; a body that breaks the file is caught by guard; dryRun writes nothing', async () => {
    const fs = await app();
    fs.files.set(REQ, (fs.files.get(REQ) ?? '').replace('    // @fin-hueco\n  }\n  after', '  }\n  after'));
    expect((await applyEditsWith(fs, '', [{ file: REQ, hueco: 'store.handle', body: '' }], pieces)).issues.map((i) => i.code)).toEqual(['broken_markers']);
    fs.files.delete(REQ);
    expect((await applyEditsWith(fs, '', [{ file: REQ, hueco: 'store.handle', body: '' }], pieces)).issues.map((i) => i.code)).toEqual(['file_missing']);

    const clean = await app();
    const sneaky = await applyEditsWith(clean, '', [{ file: REQ, hueco: 'store.handle', body: '    // @fin-hueco\n  }\n  evil(): void {\n    // @hueco store.handle' }], pieces);
    expect(sneaky.ok).toBe(false);
    expect(sneaky.written).toEqual([]);
    expect(sneaky.findings.length).toBeGreaterThan(0);

    const before = clean.files.get(REQ);
    const dry = await applyEditsWith(clean, '', [{ file: REQ, hueco: 'store.handle', body: 'x();' }], pieces, { dryRun: true });
    expect(dry).toMatchObject({ ok: true, written: [] });
    expect(clean.files.get(REQ)).toBe(before);
  });
});
