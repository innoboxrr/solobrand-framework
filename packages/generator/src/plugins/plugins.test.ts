import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec } from '../contracts.js';
import { guardWith, verifyWith } from '../checks/checks.js';
import { generateWith } from '../engine/generate.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest } from '../manifest/manifest.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { APP_COMPOSITION, SHARED_COMPOSITION, WEB_COMPOSITION } from './index.js';

const spec: AppSpec = { app: 'ecommerce', models: { Producto: { fields: { nombre: 'string|max:60' } } } };

const manifest = (id: string, patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    id,
    version: '1.0.0',
    name: { es: id, en: id },
    description: { es: id, en: id },
    publisher: 's',
    targets: { ecommerce: '^1' },
    framework: `^${GENERATOR_VERSION.split('.').slice(0, 2).join('.')}`,
    ...patch,
  });

function shop(extra: Record<string, string> = {}): Record<string, string> {
  return {
    'r/package.json': JSON.stringify({ name: 'shop', version: '1.2.0' }),
    'r/plugins/s.e.cupones/plugin.json': manifest('s.e.cupones', { requires: { 's.e.pedidos': '^1' } }),
    'r/plugins/s.e.cupones/app/index.ts': 'export default {};\n',
    'r/plugins/s.e.cupones/web/index.tsx': 'export default {};\n',
    'r/plugins/s.e.cupones/migrations/index.ts': 'export const migrations = [];\n',
    'r/plugins/s.e.cupones/lang/es.json': JSON.stringify({ 'cupones.titulo': 'Cupones' }),
    'r/plugins/s.e.cupones/lang/en.json': JSON.stringify({ 'cupones.titulo': 'Coupons' }),
    'r/plugins/s.e.pedidos/plugin.json': manifest('s.e.pedidos'),
    'r/plugins/s.e.pedidos/shared/index.ts': 'export default {};\n',
    'r/themes/s.e.aurora/theme.json': manifest('s.e.aurora'),
    'r/themes/s.e.aurora/web/index.ts': 'export default {};\n',
    ...extra,
  };
}

describe('app plugins in the generator', () => {
  it('an app without plugins gets no composition', async () => {
    const fs = memoryFileSystem({ 'r/package.json': '{}' });
    const report = await generateWith(spec, fs, { root: 'r' }, []);
    expect(report.files).toEqual([]);
  });

  it('verify and guard see the composition too: clean after generate, a hand edit is caught', async () => {
    const fs = memoryFileSystem(shop({ 'r/app.json': JSON.stringify(spec) }));
    await generateWith(spec, fs, { root: 'r' }, []);
    expect(await verifyWith(fs, 'r', [])).toEqual([]);
    expect(await guardWith(fs, 'r', [])).toEqual([]);
    const path = `r/${APP_COMPOSITION}`;
    await fs.write(path, `${(await fs.read(path)) ?? ''}export const hack = 1;
`);
    expect((await guardWith(fs, 'r', [])).map((f) => f.path)).toEqual([APP_COMPOSITION]);
  });

  it('writes one composition per layer, plugins in dependency order, themes last', async () => {
    const fs = memoryFileSystem(shop());
    const report = await generateWith(spec, fs, { root: 'r' }, []);
    expect(report.files).toEqual([APP_COMPOSITION, SHARED_COMPOSITION, WEB_COMPOSITION]);

    const app = (await fs.read(`r/${APP_COMPOSITION}`)) ?? '';
    expect(app).toContain(`context: { app: 'ecommerce', appVersion: '1.2.0', framework: '${GENERATOR_VERSION}' }`);
    expect(app.indexOf("\"id\": \"s.e.pedidos\"")).toBeLessThan(app.indexOf("\"id\": \"s.e.cupones\""));
    expect(app).toContain("import app_1 from '../plugins/s.e.cupones/app/index.js';");
    expect(app).toContain("import { migrations as migrations_1 } from '../plugins/s.e.cupones/migrations/index.js';");
    expect(app).toContain('"id": "s.e.aurora"');
    expect(app).toContain('export const pluginMigrations = plugins.migrations;');

    const web = (await fs.read(`r/${WEB_COMPOSITION}`)) ?? '';
    expect(web).toContain("import web_0 from '../../plugins/s.e.cupones/web/index.js';");
    expect(web).toContain("{ id: 's.e.aurora', kind: 'theme', entry: web_1 },");
    const shared = (await fs.read(`r/${SHARED_COMPOSITION}`)) ?? '';
    expect(shared).toContain("{ id: 's.e.pedidos', kind: 'plugin', entry: shared_0 },");

    const m = parseManifest(await fs.read(`r/${MANIFEST_PATH}`));
    expect(m?.files[APP_COMPOSITION]).toMatchObject({ kind: 'generated', generator: 'plugins' });

    const again = await generateWith(spec, fs, { root: 'r' }, []);
    expect(again.written).toEqual([]);
  });

  it('keeps an empty app composition after the last plugin goes; the layer files become obsolete', async () => {
    const fs = memoryFileSystem(shop());
    await generateWith(spec, fs, { root: 'r' }, []);
    for (const p of [...fs.files.keys()]) if (p.startsWith('r/plugins/') || p.startsWith('r/themes/')) fs.files.delete(p);
    const report = await generateWith(spec, fs, { root: 'r' }, []);
    expect(report.files).toEqual([APP_COMPOSITION]);
    expect(report.obsolete).toEqual([SHARED_COMPOSITION, WEB_COMPOSITION]);
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain('plugins: [],\n  themes: [],');
  });

  it('refuses a broken set with every problem, and writes nothing', async () => {
    const fs = memoryFileSystem(
      shop({
        'r/plugins/s.e.roto/plugin.json': '{ not json',
        'r/plugins/s.e.otro-nombre/plugin.json': manifest('s.e.distinto'),
        'r/plugins/s.e.malo/plugin.json': manifest('s.e.malo', { version: 'uno' }),
      }),
    );
    const run = generateWith(spec, fs, { root: 'r' }, []);
    await expect(run).rejects.toMatchObject({ code: 'validation_failed', messageKey: 'generator.plugins_invalid', params: { count: 3 } });
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/folder "s\.e\.otro-nombre" holds the manifest of "s\.e\.distinto"/);
    expect(fs.files.has(`r/${MANIFEST_PATH}`)).toBe(false);
  });

  it('composes each plugin’s lang/ (Worker and web), and refuses texts that are incomplete or outside the module', async () => {
    const fs = memoryFileSystem(shop());
    await generateWith(spec, fs, { root: 'r' }, []);
    const app = (await fs.read(`r/${APP_COMPOSITION}`)) ?? '';
    expect(app).toContain("import lang_1_es from '../plugins/s.e.cupones/lang/es.json';");
    expect(app).toContain('messages: { es: lang_1_es, en: lang_1_en }');
    const web = (await fs.read(`r/${WEB_COMPOSITION}`)) ?? '';
    expect(web).toContain("import lang_0_en from '../../plugins/s.e.cupones/lang/en.json';");
    expect(web).toContain('entry: web_0, messages: { es: lang_0_es, en: lang_0_en } }');

    const only = memoryFileSystem(shop({ 'r/plugins/s.e.pedidos/lang/es.json': JSON.stringify({ 'pedidos.x': 'x' }) }));
    await expect(generateWith(spec, only, { root: 'r' }, [])).rejects.toThrow(/s\.e\.pedidos has lang\/ in only one language/);
    const outside = memoryFileSystem(shop({ 'r/plugins/s.e.cupones/lang/en.json': JSON.stringify({ 'cupones.titulo': 'Coupons', 'auth.login': 'Hijack' }) }));
    await expect(generateWith(spec, outside, { root: 'r' }, [])).rejects.toThrow(/auth\.login of s\.e\.cupones must start with cupones\./);
  });

  it('refuses a layer with two entries (web/index.ts and web/index.tsx): which one counts would be a guess', async () => {
    const fs = memoryFileSystem(shop({ 'r/plugins/s.e.cupones/web/index.ts': 'export default {};\n' }));
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/s\.e\.cupones has two entries for one layer \(web\/index\.ts, web\/index\.tsx\)/);
  });

  it('a plugin imports another only through its public entries, and only one it requires', async () => {
    const ok = memoryFileSystem(
      shop({
        'r/plugins/s.e.pedidos/app/exports.ts': 'export const precio = () => 1;\n',
        'r/plugins/s.e.cupones/app/index.ts': "import { precio } from '../../s.e.pedidos/app/exports.js';\nexport default { precio };\n",
        'r/plugins/s.e.cupones/web/index.tsx': "export { x } from '../../s.e.pedidos/shared/index.js';\nexport default {};\n",
      }),
    );
    await expect(generateWith(spec, ok, { root: 'r' }, [])).resolves.toBeDefined();

    const internal = memoryFileSystem(shop({ 'r/plugins/s.e.cupones/app/index.ts': "import { x } from '../../s.e.pedidos/app/internal/db.js';\nexport default {};\n" }));
    await expect(generateWith(spec, internal, { root: 'r' }, [])).rejects.toThrow(/s\.e\.cupones imports app\/internal\/db\.js of s\.e\.pedidos: only its app\/exports\.ts/);

    const undeclared = memoryFileSystem(shop({ 'r/plugins/s.e.pedidos/shared/index.ts': "import type { C } from '../../s.e.cupones/app/exports';\nexport default {};\n" }));
    await expect(generateWith(spec, undeclared, { root: 'r' }, [])).rejects.toThrow(/s\.e\.pedidos imports s\.e\.cupones without naming it in requires/);
  });

  it('refuses plugins that do not fit the app (resolution)', async () => {
    const fs = memoryFileSystem(shop({ 'r/plugins/s.e.otra-app/plugin.json': manifest('s.e.otra-app', { targets: { inmobiliaria: '*' }, requires: { 's.e.nada': '*' } }) }));
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/is for inmobiliaria, not for ecommerce[\s\S]*requires s\.e\.nada/);
  });

  it('without a usable package.json the app version is 0.0.0', async () => {
    const files = shop({ 'r/package.json': '{ broken' });
    files['r/plugins/s.e.pedidos/plugin.json'] = manifest('s.e.pedidos', { targets: { ecommerce: '*' } });
    files['r/plugins/s.e.cupones/plugin.json'] = manifest('s.e.cupones', { targets: { ecommerce: '*' }, requires: { 's.e.pedidos': '^1' } });
    files['r/themes/s.e.aurora/theme.json'] = manifest('s.e.aurora', { targets: { ecommerce: '*' } });
    const fs = memoryFileSystem(files);
    await generateWith(spec, fs, { root: 'r' }, []);
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain("appVersion: '0.0.0'");
    fs.files.delete('r/package.json');
    fs.files.set('r/package.json', JSON.stringify({ version: '' }));
    await generateWith(spec, fs, { root: 'r' }, []);
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain("appVersion: '0.0.0'");
  });

  it('the composition it writes boots for real: definePlugins accepts it', async () => {
    const fs = memoryFileSystem(shop());
    await generateWith(spec, fs, { root: 'r' }, []);
    // Written under this package so `@solobrand/plugins` resolves from node_modules.
    const here = dirname(fileURLToPath(import.meta.url));
    const dir = mkdtempSync(join(here, '..', '..', '.composition-'));
    try {
      for (const [path, contents] of fs.files) {
        if (!path.startsWith('r/') || !/\.(ts|json)$/.test(path)) continue;
        const target = join(dir, path.slice(2));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, contents);
      }
      const mod = (await import(pathToFileURL(join(dir, APP_COMPOSITION)).href)) as { plugins: { plugins: { id: string }[]; themes: { id: string }[]; messages: { es: Record<string, string> } }; pluginMigrations: { name: string }[] };
      expect(mod.plugins.messages.es).toEqual({ 'cupones.titulo': 'Cupones' });
      expect(mod.plugins.plugins.map((p) => p.id)).toEqual(['s.e.pedidos', 's.e.cupones']);
      expect(mod.plugins.themes.map((t) => t.id)).toEqual(['s.e.aurora']);
      expect(mod.pluginMigrations.map((m) => m.name)).toEqual(['0001_01_01_000100_create_plugin_states_table']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
