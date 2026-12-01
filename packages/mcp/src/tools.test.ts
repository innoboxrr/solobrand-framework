import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { memoryFileSystem, type MemoryFileSystem } from '@solobrand/generator';
import { TOOL_NAMES, type KnowledgeEntry } from './index.js';
import { LIST_LIMIT, TOOLS, TOOLS_BY_NAME, callTool, insideRoot, installedPackages, slug, type ToolContext } from './tools.js';
import { loadKnowledge, PACKAGE_ROOT } from './knowledge.js';

const SPEC = readFileSync(join(PACKAGE_ROOT, 'src', '__fixtures__', 'bookings.app.json'), 'utf8');
const ROOT = '/app';

const entry = (id: string, locale: 'es' | 'en', title: string, body: string, tags: string[] = []): KnowledgeEntry => ({ id, locale, title, body, tags });

const KNOWLEDGE: KnowledgeEntry[] = [
  entry('recipes/add-model', 'en', 'Add a model', 'Edit app.json and regenerate the model.', ['model']),
  entry('recipes/add-model', 'es', 'Agregar un modelo', 'Edita app.json y regenera el modelo.', ['modelo']),
  entry('recipes/file-uploads', 'en', 'File uploads', 'Use @solobrand/storage and signed URLs on R2.', ['storage', 'r2']),
  entry('pitfalls/auth', 'en', 'Auth pitfalls', 'Someone else row is 404 never 403.', ['auth']),
  entry('pitfalls/huecos', 'en', 'Hueco pitfalls', 'Never edit outside a hueco.', ['huecos']),
  entry('pitfalls/huecos', 'es', 'Trampas de huecos', 'Nunca edites fuera de un hueco.', ['huecos']),
  entry('guide/intro', 'es', 'Introducción', 'El contenedor de servicios y los proveedores.', []),
];

function ctx(files: Record<string, string> = {}, extra: Partial<ToolContext> = {}): ToolContext & { fs: MemoryFileSystem } {
  return { cwd: ROOT, fs: memoryFileSystem(files), knowledge: KNOWLEDGE, ...extra } as ToolContext & { fs: MemoryFileSystem };
}

const call = (name: string, args: unknown = {}, c: ToolContext = ctx()) => callTool(name, args, c);

describe('the tool table', () => {
  it('exposes exactly TOOL_NAMES, in order, each with an object JSON schema that refuses extra properties', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    for (const tool of TOOLS) {
      expect(tool.inputSchema.type).toBe('object');
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(TOOLS_BY_NAME.get(tool.name)).toBe(tool);
      for (const req of tool.inputSchema.required ?? []) expect(Object.keys(tool.inputSchema.properties)).toContain(req);
    }
  });

  it('only generate is not read-only', () => {
    expect(TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(['generate']);
  });

  it('an unknown tool is an error result, not a throw (also for names on Object.prototype)', async () => {
    for (const name of ['nope', 'constructor', '__proto__']) {
      const r = await call(name);
      expect(r.isError).toBe(true);
      expect(r.text).toContain(name);
    }
  });

  it('invalid arguments are refused with the reason, extra properties included', async () => {
    const r = await call('framework_recipe', {});
    expect(r.isError).toBe(true);
    expect(r.text).toContain('topic');
    expect((await call('verify', { rm: '-rf' })).isError).toBe(true);
    expect((await call('docs_search', { query: 'x', limit: 999 })).isError).toBe(true);
    expect((await call('framework_overview', { locale: 'fr' })).isError).toBe(true);
    expect((await call('framework_recipe', {}, ctx({}, { locale: 'es' }))).text).toContain('Argumentos inválidos');
  });

  it('null arguments are treated as none', async () => {
    expect((await call('framework_overview', null)).isError).toBeUndefined();
  });
});

describe('framework_overview', () => {
  it('states the rules and lists recipes and pitfalls (en default, es on request)', async () => {
    const en = await call('framework_overview');
    expect(en.text).toContain('// @hueco');
    expect(en.text).toContain('regenerate');
    expect(en.text).toContain('Never edit framework files');
    expect(en.text).toMatch(/verify.*guard.*audit/);
    expect(en.text).toContain('add-model — Add a model');
    expect(en.text).toContain('auth — Auth pitfalls');
    const es = await call('framework_overview', { locale: 'es' });
    expect(es.text).toContain('Reglas');
    expect(es.text).toContain('add-model — Agregar un modelo');
    // Falls back to the other locale when a page exists only there.
    expect(es.text).toContain('file-uploads — File uploads');
  });

  it('says (none) when there is no knowledge, and honours the context locale', async () => {
    const r = await call('framework_overview', {}, ctx({}, { knowledge: [], locale: 'es' }));
    expect(r.text).toContain('(ninguna)');
  });
});

describe('framework_recipe', () => {
  it('finds a recipe by id, leaf, words or tag', async () => {
    expect((await call('framework_recipe', { topic: 'recipes/add-model' })).text).toContain('Edit app.json');
    expect((await call('framework_recipe', { topic: 'Add Model' })).text).toContain('<!-- recipes/add-model (en) -->');
    expect((await call('framework_recipe', { topic: 'upload' })).text).toContain('signed URLs');
    expect((await call('framework_recipe', { topic: 'r2' })).text).toContain('signed URLs');
    expect((await call('framework_recipe', { topic: 'signed urls please' })).text).toContain('recipes/file-uploads');
    expect((await call('framework_recipe', { topic: 'add-model', locale: 'es' })).text).toContain('Edita app.json');
  });

  it('an unknown topic lists the available recipes', async () => {
    for (const topic of ['zzz', '---']) {
      const r = await call('framework_recipe', { topic });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('add-model');
      expect(r.text).toContain('file-uploads');
    }
  });
});

describe('framework_pitfalls', () => {
  it('without an area lists the areas; with one returns its pitfalls', async () => {
    const all = await call('framework_pitfalls');
    expect(all.text).toContain('auth — Auth pitfalls');
    expect(all.text).toContain('huecos — Hueco pitfalls');
    expect((await call('framework_pitfalls', { area: '  ' })).text).toContain('auth —');
    expect((await call('framework_pitfalls', { area: 'auth' })).text).toContain('404 never 403');
    expect((await call('framework_pitfalls', { area: 'huecos', locale: 'es' })).text).toContain('Nunca edites');
  });

  it('an unknown area is an error that lists the areas', async () => {
    const r = await call('framework_pitfalls', { area: 'quantum' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('huecos');
  });
});

describe('spec_schema', () => {
  it('returns the generator JSON Schema of app.json', async () => {
    const r = await call('spec_schema');
    const schema = JSON.parse(r.text) as { title: string; required: string[] };
    expect(schema.title).toBe('SoloBrand app.json');
    expect(schema.required).toEqual(['app', 'models']);
  });
});

describe('spec_validate', () => {
  it('accepts a valid spec given as text, as an object, or read from ./app.json', async () => {
    expect((await call('spec_validate', { spec: SPEC })).text).toContain('"bookings"');
    expect((await call('spec_validate', { spec: JSON.parse(SPEC) as Record<string, unknown> })).isError).toBeUndefined();
    const fromFile = await call('spec_validate', {}, ctx({ '/app/app.json': SPEC }));
    expect(fromFile.text).toMatch(/3 model/);
    expect((await call('spec_validate', { path: 'specs/other.json' }, ctx({ '/app/specs/other.json': SPEC }))).isError).toBeUndefined();
  });

  it('lists every problem with its JSON path', async () => {
    const bad = { app: 'Bad_Name', models: { booking: { fields: { total: 'nope' } } } };
    const r = await call('spec_validate', { spec: bad });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/problem/);
    expect(r.text).toContain('app:');
    expect(r.text).toContain('generator.');
  });

  it('says when the JSON is broken or the file is missing', async () => {
    expect((await call('spec_validate', { spec: '{nope' })).text).toContain('not valid JSON');
    expect((await call('spec_validate', {}, ctx({ '/app/app.json': '{' }))).text).toContain('not valid JSON');
    expect((await call('spec_validate')).text).toContain('No app.json');
  });

  it('refuses a path outside the app directory (no reading arbitrary files)', async () => {
    const c = ctx({ '/etc/passwd.json': SPEC });
    for (const path of ['../etc/passwd.json', '/etc/passwd.json', 'a/../../etc/passwd.json', 'x\0.json']) {
      const r = await call('spec_validate', { path }, c);
      expect(r.isError).toBe(true);
      expect(r.text).toContain('outside');
    }
  });

  it('refuses a top-level __proto__ smuggled in the spec', async () => {
    const r = await call('spec_validate', { spec: '{"app":"x","models":{},"__proto__":{"admin":true}}' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('__proto__');
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });
});

describe('generate', () => {
  it('is a dry run by default: reports what would be written and writes nothing', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    const r = await call('generate', {}, c);
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain('Dry run');
    expect(r.text).toContain('app/models/Booking.ts');
    expect([...c.fs.files.keys()]).toEqual(['/app/app.json']);
  });

  it('write: true applies, then verify/guard/audit are clean and a second run changes nothing', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    const r = await call('generate', { write: true }, c);
    expect(r.text).toContain('Generated.');
    expect(await c.fs.read('/app/app/models/Booking.ts')).not.toBeNull();
    expect(await c.fs.read('/app/.solobrand/manifest.json')).not.toBeNull();
    for (const check of ['verify', 'guard', 'audit']) {
      const res = await call(check, {}, c);
      expect(res.isError).toBeUndefined();
      expect(res.text).toContain('clean');
    }
    const again = await call('generate', { write: true, locale: 'es' }, c);
    expect(again.text).toContain('Escritos (0)');
  });

  it('refuses an invalid or missing app.json', async () => {
    expect((await call('generate', {}, ctx())).isError).toBe(true);
    const r = await call('generate', {}, ctx({ '/app/app.json': '{"app":"X"}' }));
    expect(r.isError).toBe(true);
    expect(r.text).toContain('spec_invalid');
  });

  it('reports a generator failure as an error result', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    c.fs.write = () => Promise.reject(new Error('disk full'));
    const r = await call('generate', { write: true }, c);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('disk full');
  });

  it('AUD-41: write: true over a skeleton edited by hand refuses, writes nothing and offers no force', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    await call('generate', { write: true }, c);
    const model = '/app/app/models/Booking.ts';
    const edited = `${(await c.fs.read(model)) ?? ''}\nexport const mine = 1;\n`;
    await c.fs.write(model, edited);
    const before = c.fs.snapshot();
    const spec = JSON.parse(SPEC) as { models: Record<string, unknown> };
    spec.models['Note'] = { fields: { text: 'string|max:200' } };
    await c.fs.write('/app/app.json', JSON.stringify(spec));
    const r = await call('generate', { write: true }, c);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('app/models/Booking.ts');
    expect(r.text).toContain('sb generate --force');
    expect(c.fs.snapshot()).toEqual({ ...before, '/app/app.json': JSON.stringify(spec) });
    expect((await call('generate', { write: true, force: true }, c)).isError).toBe(true);
  });

  it('SEC-019: a write refused because a link leads outside the app says so (by error name), in the caller language', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    const refused = Object.assign(new Error('refused'), { name: 'OutsideRootError', path: 'app/models/Booking.ts' });
    const fs = Object.assign(c.fs, { writeInside: () => Promise.resolve(), assertInside: () => Promise.reject(refused) });
    const r = await call('generate', { write: true }, { ...c, fs });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('app/models/Booking.ts');
    expect(r.text).toContain('symlink');
    const es = await call('generate', { write: true, locale: 'es' }, { ...c, fs });
    expect(es.text).toContain('enlace simbólico');
    const nameless = Object.assign(c.fs, { assertInside: () => Promise.reject(Object.assign(new Error('odd'), { name: 'OutsideRootError' })) });
    expect((await call('generate', { write: true }, { ...c, fs: nameless })).text).toContain('odd');
  });

  it('reports orphan huecos and obsolete files', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    await call('generate', { write: true }, c);
    // Put code in a hueco of a model's request, then drop that model from the spec.
    const spec = JSON.parse(SPEC) as { models: Record<string, unknown> };
    const req = [...c.fs.files.keys()].find((p) => /requests\/dining-table\/StoreDiningTableRequest\.ts$/.test(p)) as string;
    const text = (await c.fs.read(req)) as string;
    const hueco = /\/\/ @hueco [^\n]+\n/.exec(text);
    expect(hueco).not.toBeNull();
    await c.fs.write(req, text.replace(hueco?.[0] as string, `${hueco?.[0] as string}    await keepMe();\n`));
    delete spec.models.DiningTable;
    await c.fs.write('/app/app.json', JSON.stringify(spec));
    const r = await call('generate', { write: true }, c);
    expect(r.text).toContain('Obsolete');
    expect(r.text).toContain('StoreDiningTableRequest.ts');
    expect(r.text).toContain('Orphan huecos');
  });
});

describe('verify / guard / audit', () => {
  async function generated(): Promise<ToolContext & { fs: MemoryFileSystem }> {
    const c = ctx({ '/app/app.json': SPEC });
    await call('generate', { write: true }, c);
    return c;
  }

  it('verify: a missing generated file and a stale spec are findings with a hint', async () => {
    const c = await generated();
    c.fs.delete('/app/app/models/DiningTable.ts');
    const r = await call('verify', {}, c);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('missing_file app/models/DiningTable.ts');
    expect(r.text).toContain('generate (write: true)');
    expect((await call('verify', {}, ctx())).text).toContain('missing_file');
  });

  it('guard: an edit outside a hueco is reported with path and line', async () => {
    const c = await generated();
    const path = '/app/app/models/Booking.ts';
    await c.fs.write(path, `// sneaky\n${(await c.fs.read(path)) as string}`);
    const r = await call('guard', { locale: 'es' }, c);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('edited_outside_hueco app/models/Booking.ts:1');
    expect(r.text).toContain('Mueve ese código a un hueco');
  });

  it('audit: a hand-rolled route without `// @a-mano` is flagged, with it it passes', async () => {
    const c = await generated();
    await c.fs.write('/app/app/routes/extra.ts', 'export const x = 1;\n');
    const r = await call('audit', {}, c);
    expect(r.text).toContain('hand_rolled_without_mark app/routes/extra.ts');
    await c.fs.write('/app/app/routes/extra.ts', '// @a-mano\nexport const x = 1;\n');
    expect((await call('audit', {}, c)).isError).toBeUndefined();
  });

  it('a check that throws becomes an error result', async () => {
    const c = ctx({ '/app/app.json': SPEC });
    c.fs.read = () => Promise.reject(new Error('EACCES'));
    for (const check of ['verify', 'guard', 'audit']) {
      const r = await call(check, {}, c);
      expect(r.isError).toBe(true);
      expect(r.text).toContain('EACCES');
    }
    c.fs.read = () => Promise.reject('plain');
    expect((await call('verify', {}, c)).text).toContain('plain');
  });

  it('long finding lists are cut with "…and N more"', async () => {
    const files: Record<string, string> = { '/app/app.json': SPEC };
    for (let i = 0; i < LIST_LIMIT + 5; i++) files[`/app/app/routes/hand${String(i).padStart(3, '0')}.ts`] = 'export {};\n';
    const r = await call('audit', {}, ctx(files));
    expect(r.text).toContain('…and 5 more');
  });
});

describe('docs_search', () => {
  it('ranks with BM25 across locales, preferring the asked locale for the same page', async () => {
    const r = await call('docs_search', { query: 'regenera modelo' });
    expect(r.text).toContain('recipes/add-model (es)');
    const en = await call('docs_search', { query: 'model app.json', locale: 'en' });
    expect(en.text.split('\n')[1]).toContain('recipes/add-model (en)');
    expect(en.text).not.toContain('recipes/add-model (es)');
    const es = await call('docs_search', { query: 'model app.json', locale: 'es' });
    expect(es.text).toContain('recipes/add-model (es)');
    expect((await call('docs_search', { query: 'contenedor', limit: 1 })).text).toContain('guide/intro');
  });

  it('says when nothing matches', async () => {
    expect((await call('docs_search', { query: 'kubernetes' })).text).toContain('Nothing');
  });
});

describe('package_list', () => {
  it('lists the installed @solobrand/* packages, nearest node_modules first', async () => {
    const c = ctx({
      '/app/node_modules/@solobrand/core/package.json': JSON.stringify({ version: '0.2.0', description: 'Container' }),
      '/app/node_modules/@solobrand/core/dist/index.js': '',
      '/node_modules/@solobrand/core/package.json': JSON.stringify({ version: '0.1.0', description: 'old' }),
      '/node_modules/@solobrand/http/package.json': JSON.stringify({ version: '0.1.0' }),
      '/app/node_modules/@solobrand/broken/package.json': '{',
      '/app/node_modules/@solobrand/odd/package.json': JSON.stringify({ version: 1 }),
    });
    const r = await call('package_list', {}, c);
    expect(r.text.split('\n')).toEqual([
      'Installed @solobrand/* packages:',
      '- @solobrand/broken@? — ',
      '- @solobrand/core@0.2.0 — Container',
      '- @solobrand/http@0.1.0 — ',
      '- @solobrand/odd@? — ',
    ]);
  });

  it('says when there are none', async () => {
    expect((await call('package_list')).text).toContain('No @solobrand/*');
  });

  it('skips an entry whose package.json disappears between list and read', async () => {
    const fs = memoryFileSystem({ '/x/node_modules/@solobrand/a/package.json': '{}' });
    fs.read = () => Promise.resolve(null);
    expect(await installedPackages(fs, '/x')).toEqual([]);
  });
});

describe('helpers', () => {
  it('insideRoot keeps paths inside the root', () => {
    expect(insideRoot('/app', 'app.json')).toBe('/app/app.json');
    expect(insideRoot('/app', '.')).toBe('/app');
    expect(insideRoot('/app', '..app/x')).toBe('/app/..app/x');
    expect(insideRoot('/app', '../x')).toBeNull();
    expect(insideRoot('/app', '/app2/x')).toBeNull();
  });

  it('slug folds accents and punctuation', () => {
    expect(slug('  Políticas & Dueños! ')).toBe('politicas-duenos');
  });
});

describe('with the shipped knowledge', () => {
  it('the seed answers the overview, a recipe and the pitfalls in both locales', async () => {
    const knowledge = await loadKnowledge([join(PACKAGE_ROOT, 'knowledge', 'seed')]);
    const c = ctx({}, { knowledge });
    expect((await call('framework_overview', {}, c)).text).toContain('huecos — Write business logic in huecos');
    expect((await call('framework_recipe', { topic: 'api tokens', locale: 'es' }, c)).text).toContain('Bearer');
    expect((await call('framework_pitfalls', { area: 'workers' }, c)).text).toContain('WebCrypto');
    expect((await call('docs_search', { query: 'políticas dueño 404', locale: 'es' }, c)).text).toContain('pitfalls/auth (es)');
  });
});
