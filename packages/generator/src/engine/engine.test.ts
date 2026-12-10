import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec, type GeneratedFile, type PieceGenerator } from '../contracts.js';
import { parseManifest, serializeManifest, sha256 } from '../manifest/manifest.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { canonicalJson } from '../spec/canonical.js';
import { generate, generateWith, orphanPath } from './generate.js';
import { memoryFileSystem } from './fs.js';
import { emptyHuecos } from './huecos.js';

const here = dirname(fileURLToPath(import.meta.url));

const spec = (fields: Record<string, string> = { name: 'string|max:60', total: 'money' }): AppSpec => ({
  app: 'store',
  models: { Product: { fields }, Order: { fields: { date: 'datetime' } } },
});

/** A tiny piece: one file per model with a hueco per field, one app file, one `once` file. */
const fake: PieceGenerator = {
  name: 'fake',
  generate(app, model): GeneratedFile[] {
    if (model === null) {
      return [
        { path: 'app/models.ts', kind: 'generated', generator: 'fake', contents: `export const models = ${JSON.stringify(Object.keys(app.models))};\n` },
        { path: 'README.md', kind: 'once', generator: 'fake', contents: `# ${app.app}\n` },
      ];
    }
    const lines = [`export class ${model.name} {`];
    for (const f of Object.keys(model.spec.fields)) {
      lines.push(`  ${f}(): void {`, `    // @hueco ${f}.body`, '    return;', '    // @fin-hueco', '  }');
    }
    lines.push('}', '');
    return [{ path: `app/${model.name}.ts`, kind: 'generated', generator: 'fake', contents: lines.join('\n') }];
  },
};

describe('generate', () => {
  it('regenerating twice gives identical bytes, and the second run writes nothing', async () => {
    const fs = memoryFileSystem();
    const first = await generateWith(spec(), fs, { root: 'app-root' }, [fake]);
    const snap1 = fs.snapshot();
    const second = await generateWith(spec(), fs, { root: 'app-root' }, [fake]);
    expect(fs.snapshot()).toEqual(snap1);
    expect(first.written).toContain('app/Product.ts');
    expect(second.written).toEqual([]);
    expect(second.skipped).toEqual(['README.md']);
    expect(Object.keys(snap1).every((p) => p.startsWith('app-root/'))).toBe(true);
  });

  it('is deterministic regardless of filesystem history and lists files sorted', async () => {
    const a = memoryFileSystem();
    const b = memoryFileSystem();
    const ra = await generateWith(spec(), a, { root: '' }, [fake]);
    await generateWith(spec({ other: 'text' }), b, { root: '' }, [fake]);
    await generateWith(spec(), b, { root: '' }, [fake]);
    expect(a.files.get('app/Product.ts')).toBe(b.files.get('app/Product.ts'));
    expect(ra.files).toEqual([...ra.files].sort());
  });

  it('dryRun writes nothing and reports what would change', async () => {
    const fs = memoryFileSystem();
    const dry = await generateWith(spec(), fs, { root: '', dryRun: true }, [fake]);
    expect(fs.files.size).toBe(0);
    const real = await generateWith(spec(), memoryFileSystem(), { root: '' }, [fake]);
    expect(dry.written).toEqual(real.written);
  });

  it('never overwrites a `once` file', async () => {
    const fs = memoryFileSystem({ 'README.md': '# mine\n' });
    const r = await generateWith(spec(), fs, { root: '' }, [fake]);
    expect(fs.files.get('README.md')).toBe('# mine\n');
    expect(r.skipped).toEqual(['README.md']);
  });

  it('preserves code inside a hueco across regeneration', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const edited = (fs.files.get('app/Product.ts') ?? '').replace('    // @hueco total.body\n    return;', '    // @hueco total.body\n    console.log("business");\n    return;');
    fs.files.set('app/Product.ts', edited);
    const r = await generateWith(spec({ name: 'string|max:60', extra: 'text', total: 'money' }), fs, { root: '' }, [fake]);
    const now = fs.files.get('app/Product.ts') ?? '';
    expect(now).toContain('console.log("business");');
    expect(now).toContain('extra(): void');
    expect(r.orphans).toEqual([]);
  });

  it('keeps an orphaned hueco in .solobrand/orphans and reports it', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    fs.files.set('app/Product.ts', (fs.files.get('app/Product.ts') ?? '').replace('// @hueco total.body\n    return;', '// @hueco total.body\n    charge();\n    return;'));
    const r = await generateWith(spec({ name: 'string|max:60', amount: 'money' }), fs, { root: '' }, [fake]);
    const where = orphanPath('app/Product.ts', 'total.body');
    expect(r.orphans).toEqual([{ path: 'app/Product.ts', name: 'total.body', orphan: where }]);
    expect(fs.files.get(where)).toBe('    charge();\n    return;\n');
    expect(fs.files.get('app/Product.ts')).not.toContain('charge()');
  });

  it('a second, different orphan with the same name does not overwrite the first', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const put = (code: string): void => fs.files.set('app/Product.ts', (fs.files.get('app/Product.ts') ?? '').replace(/\/\/ @hueco total\.body\n[\s\S]*?\/\/ @fin-hueco/, `// @hueco total.body\n${code}\n    // @fin-hueco`));
    put('    uno();');
    await generateWith(spec({ name: 'string' }), fs, { root: '' }, [fake]);
    await generateWith(spec(), fs, { root: '' }, [fake]);
    put('    two();');
    const r = await generateWith(spec({ name: 'string' }), fs, { root: '' }, [fake]);
    expect(fs.files.get(orphanPath('app/Product.ts', 'total.body'))).toBe('    uno();\n');
    expect(r.orphans[0]?.orphan).toBe(orphanPath('app/Product.ts', 'total.body').replace(/\.txt$/, '.2.txt'));
    expect(fs.files.get(r.orphans[0]?.orphan ?? '')).toBe('    two();\n');
  });

  it('keeps the huecos of a file the spec no longer produces and lists it as obsolete', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    fs.files.set('app/Order.ts', (fs.files.get('app/Order.ts') ?? '').replace('return;', 'enviar();'));
    const r = await generateWith({ app: 'store', models: { Product: { fields: { name: 'string' } } } }, fs, { root: '' }, [fake]);
    expect(r.obsolete).toEqual(['app/Order.ts']);
    expect(fs.files.get(orphanPath('app/Order.ts', 'date.body'))).toBe('    enviar();\n');
    expect(Object.keys(parseManifest(fs.files.get(MANIFEST_PATH) ?? null)?.files ?? {})).not.toContain('app/Order.ts');
  });

  it('keeps a whole file whose hueco markers were broken before rewriting it', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const broken = (fs.files.get('app/Product.ts') ?? '').replace('    return;\n    // @fin-hueco\n  }\n  total', '    precious();\n  }\n  total');
    fs.files.set('app/Product.ts', broken);
    // Broken markers change the skeleton: without force the run is refused (AUD-41) and nothing changes.
    const refused = await generateWith(spec(), fs, { root: '' }, [fake]);
    expect(refused.refused.map((f) => f.path)).toEqual(['app/Product.ts']);
    expect(fs.files.get('app/Product.ts')).toBe(broken);
    const r = await generateWith(spec(), fs, { root: '' }, [fake]);
    expect(r.refused).toHaveLength(1);
    const forced = await generateWith(spec(), fs, { root: '', force: true }, [fake]);
    expect(forced.orphans.filter((o) => o.name === '__file__')).toHaveLength(1);
    const kept = forced.orphans.find((o) => o.name === '__file__');
    expect(kept).toBeDefined();
    expect(fs.files.get(kept?.orphan ?? '')).toContain('precious();');
  });

  it('refuses two pieces writing the same path, and paths outside the app', async () => {
    const dup: PieceGenerator = { name: 'dup', generate: (_a, m) => (m === null ? [{ path: 'app/models.ts', kind: 'generated', generator: 'dup', contents: '' }] : []) };
    await expect(generateWith(spec(), memoryFileSystem(), { root: '' }, [fake, dup])).rejects.toMatchObject({ messageKey: 'generator.engine.duplicate_path' });
    for (const path of ['../escape.ts', '/etc/passwd', 'a/../../b', MANIFEST_PATH, '.solobrand/orphans/x.txt', 'a\\b']) {
      const bad: PieceGenerator = { name: 'bad', generate: (_a, m) => (m === null ? [{ path, kind: 'generated', generator: 'bad', contents: '' }] : []) };
      await expect(generateWith(spec(), memoryFileSystem(), { root: '' }, [bad])).rejects.toMatchObject({ messageKey: 'generator.engine.unsafe_path' });
    }
  });

  it('refuses a piece that emits unbalanced hueco markers', async () => {
    const bad: PieceGenerator = { name: 'bad', generate: (_a, m) => (m === null ? [{ path: 'x.ts', kind: 'generated', generator: 'bad', contents: '// @hueco a\n' }] : []) };
    await expect(generateWith(spec(), memoryFileSystem(), { root: '' }, [bad])).rejects.toMatchObject({ messageKey: 'generator.engine.broken_hueco' });
  });

  it('writes a manifest with skeleton hashes (huecos emptied), the spec hash and the version', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const m = parseManifest(fs.files.get(MANIFEST_PATH) ?? null);
    const file = fs.files.get('app/Product.ts') ?? '';
    expect(m?.framework).toBe(GENERATOR_VERSION);
    expect(m?.spec).toBe(await sha256(canonicalJson(spec())));
    expect(m?.files['app/Product.ts']).toEqual({ hash: await sha256(emptyHuecos(file)), kind: 'generated', generator: 'fake', huecos: ['name.body', 'total.body'] });
    expect(m?.files['README.md']?.kind).toBe('once');
    expect(fs.files.get(MANIFEST_PATH)?.endsWith('\n')).toBe(true);
  });

  it('an adopted file (ownership@1) is left as the app wrote it, and keeps its manifest entry', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const m = parseManifest(fs.files.get(MANIFEST_PATH) ?? null);
    const entry = m?.files['app/Product.ts'];
    if (m === null || entry === undefined) throw new Error('no manifest');
    const adopted = { ...entry, kind: 'adopted' as const, base: 'b'.repeat(64) };
    fs.files.set(MANIFEST_PATH, serializeManifest({ ...m, files: { ...m.files, 'app/Product.ts': adopted } }));
    fs.files.set('app/Product.ts', 'the app rewrote this file\n');
    const r = await generateWith(spec(), fs, { root: '' }, [fake]);
    expect(r.refused).toEqual([]);
    expect(r.unchanged).toContain('app/Product.ts');
    expect(fs.files.get('app/Product.ts')).toBe('the app rewrote this file\n');
    expect(parseManifest(fs.files.get(MANIFEST_PATH) ?? null)?.files['app/Product.ts']).toEqual(adopted);
  });

  it('runs the registered pieces (backend) on the bookings fixture, byte-identical twice', async () => {
    const fixture = JSON.parse(readFileSync(join(here, '../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
    const fs = memoryFileSystem();
    const first = await generate(fixture, fs, { root: '' });
    expect(first.files).toContain('app/models/Booking.ts');
    const snap = fs.snapshot();
    const again = await generate(fixture, fs, { root: '' });
    expect(fs.snapshot()).toEqual(snap);
    expect(again.written).toEqual([]);
  });
});

describe('AUD-41: code written outside a hueco is never overwritten silently', () => {
  const edit = (text: string): string => text.replace('export class Product {', 'export class Product {\n  mine(): number { return 42; }');

  it('a skeleton edited by hand refuses the whole run: nothing written, the finding names the file', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const edited = edit(fs.files.get('app/Product.ts') ?? '');
    fs.files.set('app/Product.ts', edited);
    const before = fs.snapshot();
    const r = await generateWith(spec({ name: 'string|max:60', total: 'money', extra: 'text' }), fs, { root: '' }, [fake]);
    expect(r.refused.map((f) => [f.kind, f.path, f.messageKey])).toEqual([['edited_outside_hueco', 'app/Product.ts', 'generator.finding.refused_overwrite']]);
    expect(r.written).toEqual([]);
    expect(fs.snapshot()).toEqual(before);
  });

  it('with force the whole file is kept in orphans/<path>/__file__.txt first, then regenerated', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    fs.files.set('app/Product.ts', edit(fs.files.get('app/Product.ts') ?? ''));
    const r = await generateWith(spec(), fs, { root: '', force: true }, [fake]);
    expect(r.refused).toEqual([]);
    expect(r.orphans).toEqual([{ path: 'app/Product.ts', name: '__file__', orphan: '.solobrand/orphans/app/Product.ts/__file__.txt' }]);
    expect(fs.files.get('.solobrand/orphans/app/Product.ts/__file__.txt')).toContain('mine(): number { return 42; }');
    expect(fs.files.get('app/Product.ts')).not.toContain('mine()');
  });

  it('code inside huecos, a changed app.json and template files without a manifest entry still regenerate', async () => {
    const fs = memoryFileSystem({ 'app/models.ts': 'export const models = [];\n' });
    expect((await generateWith(spec(), fs, { root: '' }, [fake])).refused).toEqual([]);
    fs.files.set('app/Product.ts', (fs.files.get('app/Product.ts') ?? '').replace('    return;', '    console.log(1);'));
    const r = await generateWith(spec({ name: 'string|max:60', total: 'money', extra: 'text' }), fs, { root: '' }, [fake]);
    expect(r.refused).toEqual([]);
    expect(fs.files.get('app/Product.ts')).toContain('console.log(1);');
    expect(fs.files.get('app/Product.ts')).toContain('extra(): void');
  });
});

describe('AUD-39: CRLF checkouts (Git for Windows, autocrlf=true)', () => {
  const crlf = (t: string): string => t.replace(/\n/g, '\r\n');

  it('a CRLF copy of a generated file is unchanged, and its huecos come back without a stray \\r', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    for (const [p, c] of [...fs.files]) if (p !== MANIFEST_PATH) fs.files.set(p, crlf(c));
    fs.files.set('app/Product.ts', (fs.files.get('app/Product.ts') ?? '').replace('    return;', '    keep();'));
    const same = await generateWith(spec(), fs, { root: '' }, [fake]);
    expect(same.refused).toEqual([]);
    expect(same.written).toEqual([]);
    // A change that does rewrite the file keeps its CRLF ending, with no mixed lines.
    const r = await generateWith(spec({ name: 'string|max:60', total: 'money', extra: 'text' }), fs, { root: '' }, [fake]);
    expect(r.written).toContain('app/Product.ts');
    const text = fs.files.get('app/Product.ts') ?? '';
    expect(text).toContain('    keep();\r\n');
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('new files are LF', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    expect(fs.files.get('app/Product.ts')).not.toContain('\r');
  });
});

describe('AUD-43: paths that differ only in case are one file on Windows and macOS', () => {
  it('collectFiles refuses them as duplicates', async () => {
    const twin: PieceGenerator = { name: 'twin', generate: (_a, m) => (m === null ? [{ path: 'APP/MODELS.TS', kind: 'generated', generator: 'twin', contents: '' }] : []) };
    await expect(generateWith(spec(), memoryFileSystem(), { root: '' }, [fake, twin])).rejects.toMatchObject({ messageKey: 'generator.engine.duplicate_path' });
  });

  it('validateSpec (via generate) refuses model names whose lowercase forms collide', async () => {
    const s: AppSpec = { app: 'store', models: { UserProfile: { fields: { a: 'string' } }, Userprofile: { fields: { b: 'string' } } } };
    await expect(generateWith(s, memoryFileSystem(), { root: '' }, [fake])).rejects.toMatchObject({ messageKey: 'generator.spec_invalid' });
  });
});

describe('version', () => {
  it('GENERATOR_VERSION matches package.json', () => {
    const pkg = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')) as { version: string };
    expect(GENERATOR_VERSION).toBe(pkg.version);
  });
});

describe('AUD-45: UNC roots seen as POSIX (//wsl$/…, //server/share/…, //?/C:/…)', () => {
  it('joinPath keeps the two leading slashes of a UNC root, and one for a POSIX root', async () => {
    const { joinPath } = await import('./fs.js');
    expect(joinPath('//wsl$/Ubuntu/home/app', 'app.json')).toBe('//wsl$/Ubuntu/home/app/app.json');
    expect(joinPath('//server/share/app/', './app/models', 'X.ts')).toBe('//server/share/app/app/models/X.ts');
    expect(joinPath('//?/C:/work/app', '.solobrand/manifest.json')).toBe('//?/C:/work/app/.solobrand/manifest.json');
    expect(joinPath('/home/app', 'a')).toBe('/home/app/a');
    expect(joinPath('///odd', 'a')).toBe('/odd/a');
    expect(joinPath('', 'a/b')).toBe('a/b');
  });

  it('generate, verify, guard and fix work under a UNC root', async () => {
    const { verifyWith, guardWith, fixWith } = await import('../checks/checks.js');
    for (const root of ['//wsl$/Ubuntu/home/me/app', '//server/share/app', '//?/C:/work/app']) {
      const fs = memoryFileSystem({ [`${root}/app.json`]: JSON.stringify(spec()) });
      const r = await generateWith(spec(), fs, { root }, [fake]);
      expect(r.written).toContain('app/Product.ts');
      expect(fs.files.has(`${root}/app/Product.ts`)).toBe(true);
      expect(await verifyWith(fs, root, [fake]), root).toEqual([]);
      expect(await guardWith(fs, root, [fake]), root).toEqual([]);
      expect((await fixWith(fs, root, [fake])).remaining).toEqual([]);
    }
  });
});
