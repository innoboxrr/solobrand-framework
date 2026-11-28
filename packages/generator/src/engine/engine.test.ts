import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec, type GeneratedFile, type PieceGenerator } from '../contracts.js';
import { parseManifest, sha256 } from '../manifest/manifest.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { canonicalJson } from '../spec/canonical.js';
import { generate, generateWith, orphanPath } from './generate.js';
import { memoryFileSystem } from './fs.js';
import { emptyHuecos } from './huecos.js';

const here = dirname(fileURLToPath(import.meta.url));

const spec = (fields: Record<string, string> = { nombre: 'string|max:60', total: 'money' }): AppSpec => ({
  app: 'tienda',
  models: { Producto: { fields }, Pedido: { fields: { fecha: 'datetime' } } },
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
    expect(first.written).toContain('app/Producto.ts');
    expect(second.written).toEqual([]);
    expect(second.skipped).toEqual(['README.md']);
    expect(Object.keys(snap1).every((p) => p.startsWith('app-root/'))).toBe(true);
  });

  it('is deterministic regardless of filesystem history and lists files sorted', async () => {
    const a = memoryFileSystem();
    const b = memoryFileSystem();
    const ra = await generateWith(spec(), a, { root: '' }, [fake]);
    await generateWith(spec({ otro: 'text' }), b, { root: '' }, [fake]);
    await generateWith(spec(), b, { root: '' }, [fake]);
    expect(a.files.get('app/Producto.ts')).toBe(b.files.get('app/Producto.ts'));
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
    const edited = (fs.files.get('app/Producto.ts') ?? '').replace('    // @hueco total.body\n    return;', '    // @hueco total.body\n    console.log("negocio");\n    return;');
    fs.files.set('app/Producto.ts', edited);
    const r = await generateWith(spec({ nombre: 'string|max:60', extra: 'text', total: 'money' }), fs, { root: '' }, [fake]);
    const now = fs.files.get('app/Producto.ts') ?? '';
    expect(now).toContain('console.log("negocio");');
    expect(now).toContain('extra(): void');
    expect(r.orphans).toEqual([]);
  });

  it('keeps an orphaned hueco in .solobrand/orphans and reports it', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    fs.files.set('app/Producto.ts', (fs.files.get('app/Producto.ts') ?? '').replace('// @hueco total.body\n    return;', '// @hueco total.body\n    cobrar();\n    return;'));
    const r = await generateWith(spec({ nombre: 'string|max:60', importe: 'money' }), fs, { root: '' }, [fake]);
    const where = orphanPath('app/Producto.ts', 'total.body');
    expect(r.orphans).toEqual([{ path: 'app/Producto.ts', name: 'total.body', orphan: where }]);
    expect(fs.files.get(where)).toBe('    cobrar();\n    return;\n');
    expect(fs.files.get('app/Producto.ts')).not.toContain('cobrar()');
  });

  it('a second, different orphan with the same name does not overwrite the first', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const put = (code: string): void => fs.files.set('app/Producto.ts', (fs.files.get('app/Producto.ts') ?? '').replace(/\/\/ @hueco total\.body\n[\s\S]*?\/\/ @fin-hueco/, `// @hueco total.body\n${code}\n    // @fin-hueco`));
    put('    uno();');
    await generateWith(spec({ nombre: 'string' }), fs, { root: '' }, [fake]);
    await generateWith(spec(), fs, { root: '' }, [fake]);
    put('    dos();');
    const r = await generateWith(spec({ nombre: 'string' }), fs, { root: '' }, [fake]);
    expect(fs.files.get(orphanPath('app/Producto.ts', 'total.body'))).toBe('    uno();\n');
    expect(r.orphans[0]?.orphan).toBe(orphanPath('app/Producto.ts', 'total.body').replace(/\.txt$/, '.2.txt'));
    expect(fs.files.get(r.orphans[0]?.orphan ?? '')).toBe('    dos();\n');
  });

  it('keeps the huecos of a file the spec no longer produces and lists it as obsolete', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    fs.files.set('app/Pedido.ts', (fs.files.get('app/Pedido.ts') ?? '').replace('return;', 'enviar();'));
    const r = await generateWith({ app: 'tienda', models: { Producto: { fields: { nombre: 'string' } } } }, fs, { root: '' }, [fake]);
    expect(r.obsolete).toEqual(['app/Pedido.ts']);
    expect(fs.files.get(orphanPath('app/Pedido.ts', 'fecha.body'))).toBe('    enviar();\n');
    expect(Object.keys(parseManifest(fs.files.get(MANIFEST_PATH) ?? null)?.files ?? {})).not.toContain('app/Pedido.ts');
  });

  it('keeps a whole file whose hueco markers were broken before rewriting it', async () => {
    const fs = memoryFileSystem();
    await generateWith(spec(), fs, { root: '' }, [fake]);
    const broken = (fs.files.get('app/Producto.ts') ?? '').replace('    return;\n    // @fin-hueco\n  }\n  total', '    precioso();\n  }\n  total');
    fs.files.set('app/Producto.ts', broken);
    const r = await generateWith(spec(), fs, { root: '' }, [fake]);
    const kept = r.orphans.find((o) => o.name === '__file__');
    expect(kept).toBeDefined();
    expect(fs.files.get(kept?.orphan ?? '')).toContain('precioso();');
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
    const file = fs.files.get('app/Producto.ts') ?? '';
    expect(m?.framework).toBe(GENERATOR_VERSION);
    expect(m?.spec).toBe(await sha256(canonicalJson(spec())));
    expect(m?.files['app/Producto.ts']).toEqual({ hash: await sha256(emptyHuecos(file)), kind: 'generated', generator: 'fake', huecos: ['nombre.body', 'total.body'] });
    expect(m?.files['README.md']?.kind).toBe('once');
    expect(fs.files.get(MANIFEST_PATH)?.endsWith('\n')).toBe(true);
  });

  it('runs the registered pieces (backend) on the reservas fixture, byte-identical twice', async () => {
    const fixture = JSON.parse(readFileSync(join(here, '../../fixtures/reservas.app.json'), 'utf8')) as AppSpec;
    const fs = memoryFileSystem();
    const first = await generate(fixture, fs, { root: '' });
    expect(first.files).toContain('app/models/Reserva.ts');
    const snap = fs.snapshot();
    const again = await generate(fixture, fs, { root: '' });
    expect(fs.snapshot()).toEqual(snap);
    expect(again.written).toEqual([]);
  });
});

describe('version', () => {
  it('GENERATOR_VERSION matches package.json', () => {
    const pkg = JSON.parse(readFileSync(join(here, '../../package.json'), 'utf8')) as { version: string };
    expect(GENERATOR_VERSION).toBe(pkg.version);
  });
});
