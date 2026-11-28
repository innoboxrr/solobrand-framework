/** T-GE-1, T-GE-2, T-GE-3 — what an app.json (written by a person, an AI or a prompt) can make the generator emit. */
import { describe, expect, it } from 'vitest';
import type { AppSpec, GeneratedFile, ModelSpec } from '@solobrand/generator';
import { backendPieces } from '../targets.js';

function generateAll(app: AppSpec): { files: GeneratedFile[]; errors: string[] } {
  const files: GeneratedFile[] = [];
  const errors: string[] = [];
  for (const piece of backendPieces) {
    try {
      files.push(...piece.generate(app, null));
    } catch (e) {
      errors.push(String(e));
    }
    for (const [name, spec] of Object.entries(app.models)) {
      try {
        files.push(...piece.generate(app, { name, spec }));
      } catch (e) {
        errors.push(String(e));
      }
    }
  }
  return { files, errors };
}

const owned = (fields: Record<string, string>): ModelSpec => ({ fields, policy: { owner: 'user_id' } });
const spec = (models: Record<string, ModelSpec>): AppSpec => ({ app: 'demo', models });
const spec_ = spec;

describe('safe defaults in generated code (T-GE-1)', () => {
  const { files } = generateAll(spec({ Nota: { ...owned({ titulo: 'string|max:120', cuerpo: 'string' }), searchable: ['titulo', 'cuerpo'] } }));
  const byPath = (re: RegExp) => files.filter((f) => re.test(f.path)).map((f) => f.contents).join('\n');

  it('every generated route group is behind auth', () => {
    const routes = byPath(/^app\/routes\//);
    expect(routes).toMatch(/middleware: \['auth'\]/);
  });

  it('the owner column is never a validated (client-settable) field and is set from the session', () => {
    const requests = byPath(/Store|Update/);
    expect(requests).not.toMatch(/^\s+user_id: /m);
    expect(requests).toMatch(/user_id: userOf\(ctx\)\.id/);
  });

  it('a field named like the owner column is refused', () => {
    const { files: f, errors } = generateAll(spec({ Nota: owned({ user_id: 'integer' }) }));
    expect(errors.length > 0 || f.length === 0).toBe(true);
  });

  it('every owned query carries the owner scope (ownedBy); orWhere only inside one where(fn) group (SEC-004)', () => {
    const requests = byPath(/requests\//);
    expect(requests).toMatch(/\.ownedBy\('user_id', user\.id\)/);
    expect(requests).not.toMatch(/\.where\('user_id', user\.id\)/);
    expect(byPath(/IndexNotaRequest/)).toContain("query.where((g) => g.where('titulo', 'like', search).orWhere('cuerpo', 'like', search))");
    expect(requests.replace(/where\(\(g\) => [^;]*\)\);/g, '')).not.toMatch(/orWhere/);
  });

  it('index serializes through the model (hidden applied, see SEC-005)', () => {
    expect(byPath(/IndexNotaRequest/)).toMatch(/new Nota\(row\)\.toJSON\(\)/);
  });

  it('policies deny by default and answer 404 to non-owners (hide)', () => {
    expect(byPath(/policies\/NotaPolicy/)).toMatch(/Deny by default/);
    expect(byPath(/support\.ts$/)).toMatch(/hide: true/);
  });
});

describe('code and path injection from app.json (T-GE-2, T-GE-3)', () => {
  const hostileModels = [
    'X {} ; globalThis.pwned = 1; export class Y',
    "X'); globalThis.pwned = 1; ('",
    '../../../../tmp/Pwned',
    'Nota/../../Escape',
    'Nota\nglobalThis.pwned = 1',
  ];

  // SEC-009 (fixed): the backend pieces refuse non-identifier model names (assertSafeModel) and unsafe paths.
  it.each(hostileModels)('SEC-009: model name %j is refused or never reaches code or paths', (name) => {
    const { files } = generateAll(spec({ [name]: owned({ titulo: 'string' }) }));
    for (const f of files) {
      expect(f.path.split('/'), f.path).not.toContain('..');
      expect(f.path).toMatch(/^[a-z0-9_./-]+$/i);
      expect(f.contents).not.toMatch(/pwned/);
    }
  });

  it.each([
    "titulo'); globalThis.pwned = 1; ('",
    'titulo: 1 }; globalThis.pwned = 1; const z = { a',
  ])('a hostile FIELD name is quoted in code (%j)', (field) => {
    const { files } = generateAll(spec({ Nota: owned({ [field]: 'string' }) }));
    for (const f of files) expect(f.contents, f.path).not.toMatch(/^[^'/]*globalThis\.pwned = 1/m);
  });

  it.each(["demo'); globalThis.pwned = 1; ('", '../../../tmp/pwned', 'demo\nglobalThis.pwned = 1', 'demo`${globalThis.pwned = 1}`'])(
    'SEC-009 (verify): a hostile APP name %j never reaches code or paths',
    (appName) => {
      const { files } = generateAll({ app: appName, models: { Nota: owned({ titulo: 'string' }) } });
      for (const f of files) {
        expect(f.path.split('/'), f.path).not.toContain('..');
        expect(f.contents, f.path).not.toMatch(/^[^'`"/]*globalThis\.pwned = 1/m);
        expect(f.contents, f.path).not.toContain('${globalThis.pwned');
      }
    },
  );

  it('SEC-009 (verify): enum values, events and scopes with code are refused', () => {
    for (const spec of [
      { fields: { estado: "enum:a,b'); globalThis.pwned = 1; ('" }, policy: { owner: 'user_id' } },
      { fields: { titulo: 'string' }, policy: { owner: 'user_id' }, events: { store: "x.y'); globalThis.pwned = 1; ('" } },
      { fields: { titulo: 'string' }, policy: { owner: 'user_id', scopes: { index: "a'); globalThis.pwned = 1; ('" } } },
    ] as ModelSpec[]) {
      const { files } = generateAll(spec_({ Nota: spec }));
      for (const f of files) expect(f.contents, f.path).not.toMatch(/^[^'/]*globalThis\.pwned = 1/m);
    }
  });

});
