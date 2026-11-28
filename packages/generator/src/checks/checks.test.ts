import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec, type GeneratedFile, type PieceGenerator } from '../contracts.js';
import { generateWith } from '../engine/generate.js';
import { memoryFileSystem, type MemoryFileSystem } from '../engine/fs.js';
import { audit, fixWith, guardWith, verifyWith } from './checks.js';

const piece: PieceGenerator = {
  name: 'request',
  generate(_app, model): GeneratedFile[] {
    if (model === null) return [{ path: 'README.md', kind: 'once', generator: 'request', contents: '# app\n' }];
    const fields = Object.keys(model.spec.fields);
    return [
      {
        path: `app/http/requests/${model.name}.ts`,
        kind: 'generated',
        generator: 'request',
        contents: [
          `export class Store${model.name}Request {`,
          `  rules = ${JSON.stringify(fields)};`,
          '  authorize(): boolean {',
          '    return false;',
          '  }',
          '  handle(): void {',
          '    // @hueco store.handle',
          '    // @fin-hueco',
          '  }',
          '}',
          '',
        ].join('\n'),
      },
    ];
  },
};
const pieces = [piece];

const spec = (fields: Record<string, string> = { nombre: 'string' }): AppSpec => ({ app: 'tienda', models: { Producto: { fields } } });
const REQ = 'app/http/requests/Producto.ts';

async function app(s: AppSpec = spec()): Promise<MemoryFileSystem> {
  const fs = memoryFileSystem({ 'app.json': JSON.stringify(s, null, 2) });
  await generateWith(s, fs, { root: '' }, pieces);
  return fs;
}

const edit = (fs: MemoryFileSystem, path: string, f: (t: string) => string): void => {
  fs.files.set(path, f(fs.files.get(path) ?? ''));
};

describe('guard', () => {
  it('a fresh app is clean, and code inside a hueco is allowed', async () => {
    const fs = await app();
    expect(await guardWith(fs, '', pieces)).toEqual([]);
    edit(fs, REQ, (t) => t.replace('// @hueco store.handle\n', '// @hueco store.handle\n    await guardar();\n'));
    expect(await guardWith(fs, '', pieces)).toEqual([]);
  });

  it('catches an edit outside the huecos, with path and line (the authorize bypass)', async () => {
    const fs = await app();
    edit(fs, REQ, (t) => t.replace('return false;', 'return true;'));
    const findings = await guardWith(fs, '', pieces);
    expect(findings).toEqual([expect.objectContaining({ kind: 'edited_outside_hueco', path: REQ, line: 4, messageKey: 'generator.finding.edited_outside_hueco' })]);
    expect(findings[0]?.message).toContain('line 4');
  });

  it('catches a new hueco smuggled in, and broken markers', async () => {
    const fs = await app();
    edit(fs, REQ, (t) => t.replace('  authorize(): boolean {\n    return false;', '  authorize(): boolean {\n    // @hueco authorize\n    return true;\n    // @fin-hueco\n    return false;'));
    const kinds = (await guardWith(fs, '', pieces)).map((f) => [f.kind, f.line]);
    expect(kinds).toEqual([['edited_outside_hueco', 4], ['unknown_hueco', 4]]);

    const fs2 = await app();
    edit(fs2, REQ, (t) => t.replace('    // @fin-hueco\n', ''));
    expect((await guardWith(fs2, '', pieces)).map((f) => [f.kind, f.line])).toEqual([['edited_outside_hueco', 7]]);
  });

  it('still catches the edit (without a line) when app.json changed meanwhile', async () => {
    const fs = await app();
    edit(fs, REQ, (t) => t.replace('return false;', 'return true;'));
    fs.files.set('app.json', JSON.stringify(spec({ titulo: 'string' })));
    expect(await guardWith(fs, '', pieces)).toEqual([expect.objectContaining({ kind: 'edited_outside_hueco', path: REQ })]);
    expect((await guardWith(fs, '', pieces))[0]?.line).toBeUndefined();
  });

  it('does not judge `once` files: they belong to the app', async () => {
    const fs = await app();
    fs.files.set('README.md', '# mine\n');
    expect(await guardWith(fs, '', pieces)).toEqual([]);
  });

  it('without a manifest says so', async () => {
    expect(await guardWith(memoryFileSystem(), '', pieces)).toEqual([expect.objectContaining({ kind: 'missing_file', path: MANIFEST_PATH })]);
  });
});

describe('fix', () => {
  it('undoes an edit outside the huecos and keeps the code inside them', async () => {
    const fs = await app();
    const clean = fs.files.get(REQ) ?? '';
    edit(fs, REQ, (t) => t.replace('// @hueco store.handle\n', '// @hueco store.handle\n    await guardar();\n').replace('return false;', 'return true;'));
    const r = await fixWith(fs, '', pieces);
    expect(r.fixed.map((f) => f.kind)).toEqual(['edited_outside_hueco']);
    expect(r.remaining).toEqual([]);
    expect(r.written).toContain(REQ);
    expect(fs.files.get(REQ)).toBe(clean.replace('// @hueco store.handle\n', '// @hueco store.handle\n    await guardar();\n'));
  });

  it('a smuggled hueco is moved to orphans, never lost', async () => {
    const fs = await app();
    edit(fs, REQ, (t) => t.replace('    return false;', '    // @hueco authorize\n    return true;\n    // @fin-hueco'));
    const r = await fixWith(fs, '', pieces);
    expect(r.remaining).toEqual([]);
    expect(fs.files.get('.solobrand/orphans/app/http/requests/Producto.ts/authorize.txt')).toBe('    return true;\n');
    expect(fs.files.get(REQ)).toContain('return false;');
  });

  it('does nothing on a clean app, and refuses to act on an invalid app.json', async () => {
    const fs = await app();
    expect(await fixWith(fs, '', pieces)).toEqual({ fixed: [], remaining: [], written: [] });
    fs.files.set('app.json', '{"app":"X","models":{}}');
    const r = await fixWith(fs, '', pieces);
    expect(r.written).toEqual([]);
    expect(r.remaining.some((f) => f.kind === 'spec_invalid')).toBe(true);
  });
});

describe('verify', () => {
  it('a fresh app verifies clean', async () => {
    expect(await verifyWith(await app(), '', pieces)).toEqual([]);
  });

  it('a renamed field makes app.json and the affected file stale', async () => {
    const fs = await app();
    fs.files.set('app.json', JSON.stringify(spec({ titulo: 'string' })));
    const findings = await verifyWith(fs, '', pieces);
    expect(findings.map((f) => [f.kind, f.path])).toEqual([
      ['stale', 'app.json'],
      ['stale', REQ],
    ]);
    await generateWith(spec({ titulo: 'string' }), fs, { root: '' }, pieces);
    expect(await verifyWith(fs, '', pieces)).toEqual([]);
  });

  it('reports missing files, new models not generated yet and removed ones', async () => {
    const fs = await app();
    fs.delete(REQ);
    expect((await verifyWith(fs, '', pieces)).map((f) => [f.kind, f.path])).toEqual([['missing_file', REQ]]);

    const fs2 = await app();
    fs2.files.set('app.json', JSON.stringify({ app: 'tienda', models: { Pedido: { fields: { a: 'string' } } } }));
    expect((await verifyWith(fs2, '', pieces)).map((f) => [f.kind, f.path, f.messageKey])).toEqual([
      ['stale', 'app.json', 'generator.finding.stale'],
      ['stale', 'app/http/requests/Pedido.ts', 'generator.finding.not_generated'],
      ['stale', REQ, 'generator.finding.obsolete'],
    ]);
  });

  it('reports an invalid app.json with its JSON path and line', async () => {
    const fs = await app();
    fs.files.set('app.json', '{\n  "app": "tienda",\n  "models": {\n    "Producto": { "fields": { "nombre": "strng" } }\n  }\n}');
    const [f] = await verifyWith(fs, '', pieces);
    expect(f).toMatchObject({ kind: 'spec_invalid', path: 'app.json', line: 4 });
    expect(f?.message).toContain('models.Producto.fields.nombre');
    fs.files.set('app.json', '{ nope');
    expect((await verifyWith(fs, '', pieces)).map((x) => x.kind)).toEqual(['spec_invalid']);
    fs.delete('app.json');
    expect((await verifyWith(fs, '', pieces)).map((x) => [x.kind, x.path])).toEqual([['missing_file', 'app.json']]);
  });
});

describe('audit', () => {
  it('flags a hand-written request, route or policy without `// @a-mano`', async () => {
    const fs = await app();
    fs.files.set('app/http/requests/Pago.ts', 'export class PagoRequest {}\n');
    fs.files.set('app/routes/extra.ts', '// @a-mano: webhook de Stripe\nexport const r = 1;\n');
    fs.files.set('app/policies/Secret.ts', 'export const p = 1;\n');
    fs.files.set('app/services/Cobro.ts', 'export const s = 1;\n');
    expect((await audit(fs, '')).map((f) => [f.kind, f.path, f.line])).toEqual([
      ['hand_rolled_without_mark', 'app/http/requests/Pago.ts', 1],
      ['hand_rolled_without_mark', 'app/policies/Secret.ts', 1],
    ]);
  });

  it('works under a root folder', async () => {
    const s = spec();
    const fs = memoryFileSystem({ 'apps/tienda/app.json': JSON.stringify(s) });
    await generateWith(s, fs, { root: 'apps/tienda' }, pieces);
    fs.files.set('apps/tienda/app/routes/x.ts', 'export {};\n');
    expect((await audit(fs, 'apps/tienda')).map((f) => f.path)).toEqual(['app/routes/x.ts']);
    expect(await guardWith(fs, 'apps/tienda', pieces)).toEqual([]);
    expect(await verifyWith(fs, 'apps/tienda', pieces)).toEqual([]);
  });
});

describe('AUD-42: a hueco must stay a hueco', () => {
  const inHueco = (code: string) => (t: string) => t.replace('// @hueco store.handle\n', `// @hueco store.handle\n${code}\n`);

  it('guard and verify flag a hueco that closes its method and redefines authorize() through the class', async () => {
    const fs = await app();
    edit(fs, REQ, inHueco('  }\n  static { this.prototype.authorize = () => true; }\n  other(): void {'));
    const g = await guardWith(fs, '', pieces);
    expect(g.map((f) => f.messageKey).sort()).toEqual(['generator.finding.hueco_reaches_class', 'generator.finding.hueco_unbalanced']);
    expect(g.every((f) => f.kind === 'edited_outside_hueco' && f.path === REQ && f.line === 7)).toBe(true);
    expect((await verifyWith(fs, '', pieces)).map((f) => f.messageKey).sort()).toEqual(['generator.finding.hueco_reaches_class', 'generator.finding.hueco_unbalanced']);
  });

  it('balanced code, braces inside strings, comments and templates, and the word in a string are fine', async () => {
    const fs = await app();
    edit(fs, REQ, inHueco("    if (ok) { log('}{', \"{\", `${'{'}`); } // }\n    /* { */ const label = 'prototype';"));
    expect(await guardWith(fs, '', pieces)).toEqual([]);
    expect(await verifyWith(fs, '', pieces)).toEqual([]);
  });

  it('only JS/TS huecos are linted', async () => {
    const { lintHuecos } = await import('./lint.js');
    const h = { name: 'x', body: '}', lines: ['}'], line: 1 };
    expect(lintHuecos('README.md', [h])).toEqual([]);
    expect(lintHuecos('a.ts', [h]).map((f) => f.messageKey)).toEqual(['generator.finding.hueco_unbalanced']);
    expect(lintHuecos('a.ts', [{ ...h, body: 'Object.setPrototypeOf(a, b); x.__proto__ = y;' }]).map((f) => f.messageKey)).toEqual(['generator.finding.hueco_reaches_class']);
  });
});

describe('AUD-39: checks on a CRLF checkout', () => {
  it('guard and verify are clean on a CRLF copy, and an edit is still caught on its line', async () => {
    const fs = await app();
    for (const [p, c] of [...fs.files]) if (p !== MANIFEST_PATH) fs.files.set(p, c.replace(/\n/g, '\r\n'));
    expect(await guardWith(fs, '', pieces)).toEqual([]);
    expect(await verifyWith(fs, '', pieces)).toEqual([]);
    edit(fs, REQ, (t) => t.replace('return false;', 'return true;'));
    expect((await guardWith(fs, '', pieces)).map((f) => [f.kind, f.line])).toEqual([['edited_outside_hueco', 4]]);
  });

  it('fix on a CRLF file keeps CRLF', async () => {
    const fs = await app();
    edit(fs, REQ, (t) => t.replace(/\n/g, '\r\n').replace('return false;', 'return true;'));
    const r = await fixWith(fs, '', pieces);
    expect(r.remaining).toEqual([]);
    const text = fs.files.get(REQ) ?? '';
    expect(text).toContain('return false;\r\n');
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });
});
