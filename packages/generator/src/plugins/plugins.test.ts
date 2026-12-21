import ts from 'typescript';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec, type PieceGenerator } from '../contracts.js';
import { guardWith, verifyWith } from '../checks/checks.js';
import { composeAppPlugins, generateWith } from '../engine/generate.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest } from '../manifest/manifest.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { APP_COMPOSITION, SHARED_COMPOSITION, WEB_COMPOSITION } from './index.js';

const spec: AppSpec = { app: 'ecommerce', models: { Product: { fields: { name: 'string|max:60' } } } };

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
    'r/plugins/s.e.coupons/plugin.json': manifest('s.e.coupons', { requires: { 's.e.orders': '^1' } }),
    'r/plugins/s.e.coupons/app/index.ts': 'export default {};\n',
    'r/plugins/s.e.coupons/web/index.tsx': 'export default {};\n',
    'r/plugins/s.e.coupons/migrations/index.ts': 'export const migrations = [];\n',
    'r/plugins/s.e.coupons/lang/es.json': JSON.stringify({ 'coupons.title': 'Coupons' }),
    'r/plugins/s.e.coupons/lang/en.json': JSON.stringify({ 'coupons.title': 'Coupons' }),
    'r/plugins/s.e.orders/plugin.json': manifest('s.e.orders'),
    'r/plugins/s.e.orders/shared/index.ts': 'export default {};\n',
    'r/themes/s.e.aurora/theme.json': manifest('s.e.aurora'),
    'r/themes/s.e.aurora/web/index.ts': 'export default {};\n',
    ...extra,
  };
}

const hostFiles = (parts: Record<string, string> = { team: '1.0.0' }): Record<string, string> => ({
  'r/host/package.json': JSON.stringify({ name: '@solobrand/host', private: true, host: parts, exports: Object.fromEntries(Object.keys(parts).map((p) => [`./${p}`, `./${p}.ts`])) }),
  'r/host/team.ts': 'export async function requireManager() {}\n',
});

describe('the host contract in the generator (P24-141.3)', () => {
  it('an app with a host gets the composition, with the parts it provides in the context', async () => {
    const fs = memoryFileSystem({ 'r/package.json': '{}', ...hostFiles() });
    const report = await generateWith(spec, fs, { root: 'r' }, []);
    expect(report.files).toEqual([APP_COMPOSITION, WEB_COMPOSITION]);
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain("host: { team: '1.0.0' } }");
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain("export const hostCurrencies: HostCurrency['currencies'] | null = null;");
  });

  it('a part whose name is not an identifier (media-server) is quoted in the context, so the composition parses', async () => {
    const fs = memoryFileSystem({ 'r/package.json': '{}', ...hostFiles({ team: '1.0.0', 'media-server': '1.0.0' }), 'r/host/media-server.ts': 'export async function importMedia() {}\n' });
    await generateWith(spec, fs, { root: 'r' }, []);
    const app = (await fs.read(`r/${APP_COMPOSITION}`)) ?? '';
    expect(app).toContain("host: { team: '1.0.0', 'media-server': '1.0.0' } }");
    const parsed = ts.transpileModule(app, { reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.ESNext } });
    expect(parsed.diagnostics ?? []).toEqual([]);
  });

  it('the host currency part is exported for the cron (hostCurrencies)', async () => {
    const files = hostFiles({ currency: '1.1.0' });
    delete files['r/host/team.ts'];
    const fs = memoryFileSystem({ 'r/package.json': '{}', ...files, 'r/host/currency.ts': 'export async function currencies() { return null; }\n' });
    await generateWith(spec, fs, { root: 'r' }, []);
    const app = (await fs.read(`r/${APP_COMPOSITION}`)) ?? '';
    expect(app).toContain("import { currencies } from '@solobrand/host/currency';");
    expect(app).toContain("export const hostCurrencies: HostCurrency['currencies'] | null = currencies;");
  });

  it('a plugin that imports a host part it does not declare is refused', async () => {
    const fs = memoryFileSystem(shop({ ...hostFiles(), 'r/plugins/s.e.orders/shared/index.ts': "import { requireManager } from '@solobrand/host/team';\nexport default requireManager;\n" }));
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/without declaring the host part team/);
  });

  it('an unknown host module is refused', async () => {
    const fs = memoryFileSystem(shop({ ...hostFiles(), 'r/plugins/s.e.orders/shared/index.ts': "import x from '@solobrand/host/payroll';\nexport default x;\n" }));
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/not a module of the host contract/);
  });

  it('a plugin that needs a part the app does not provide is refused; declared and provided, it composes', async () => {
    const needs = { 'r/plugins/s.e.orders/plugin.json': manifest('s.e.orders', { host: { team: '^1' } }), 'r/plugins/s.e.orders/shared/index.ts': "import { requireManager } from '@solobrand/host/team';\nexport default requireManager;\n" };
    await expect(generateWith(spec, memoryFileSystem(shop(needs)), { root: 'r' }, [])).rejects.toThrow(/needs the host part team/);
    const fs = memoryFileSystem(shop({ ...needs, ...hostFiles() }));
    expect((await generateWith(spec, fs, { root: 'r' }, [])).refused).toEqual([]);
  });

  it('a host facade that misses what its part promises, or points at no file, is refused', async () => {
    const missing = memoryFileSystem({ 'r/package.json': '{}', ...hostFiles(), 'r/host/team.ts': 'export const other = 1;\n' });
    await expect(generateWith(spec, missing, { root: 'r' }, [])).rejects.toThrow(/does not export requireManager/);
    const files = hostFiles();
    delete files['r/host/team.ts'];
    await expect(generateWith(spec, memoryFileSystem({ 'r/package.json': '{}', ...files }), { root: 'r' }, [])).rejects.toThrow(/does not exist/);
  });
});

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
    expect(app.indexOf("\"id\": \"s.e.orders\"")).toBeLessThan(app.indexOf("\"id\": \"s.e.coupons\""));
    expect(app).toContain("import app_1 from '../plugins/s.e.coupons/app/index.js';");
    expect(app).toContain("import { migrations as migrations_1 } from '../plugins/s.e.coupons/migrations/index.js';");
    expect(app).toContain('"id": "s.e.aurora"');
    expect(app).toContain('export const pluginMigrations = plugins.migrations;');

    const web = (await fs.read(`r/${WEB_COMPOSITION}`)) ?? '';
    expect(web).toContain("import web_0 from '../../plugins/s.e.coupons/web/index.js';");
    expect(web).toContain("{ id: 's.e.aurora', kind: 'theme', entry: web_1 },");
    const shared = (await fs.read(`r/${SHARED_COMPOSITION}`)) ?? '';
    expect(shared).toContain("{ id: 's.e.orders', kind: 'plugin', entry: shared_0 },");

    const m = parseManifest(await fs.read(`r/${MANIFEST_PATH}`));
    expect(m?.files[APP_COMPOSITION]).toMatchObject({ kind: 'generated', generator: 'plugins' });

    const again = await generateWith(spec, fs, { root: 'r' }, []);
    expect(again.written).toEqual([]);
  });

  it('keeps an empty app and web composition after the last plugin goes; the shared one becomes obsolete', async () => {
    const fs = memoryFileSystem(shop());
    await generateWith(spec, fs, { root: 'r' }, []);
    for (const p of [...fs.files.keys()]) if (p.startsWith('r/plugins/') || p.startsWith('r/themes/')) fs.files.delete(p);
    const report = await generateWith(spec, fs, { root: 'r' }, []);
    expect(report.files).toEqual([APP_COMPOSITION, WEB_COMPOSITION]);
    expect(report.obsolete).toEqual([SHARED_COMPOSITION]);
    expect(await fs.read(`r/${WEB_COMPOSITION}`)).toContain('export const webPlugins: readonly {');
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain('plugins: [],\n  themes: [],');
  });

  it('refuses a broken set with every problem, and writes nothing', async () => {
    const fs = memoryFileSystem(
      shop({
        'r/plugins/s.e.roto/plugin.json': '{ not json',
        'r/plugins/s.e.other-name/plugin.json': manifest('s.e.different'),
        'r/plugins/s.e.malo/plugin.json': manifest('s.e.malo', { version: 'uno' }),
      }),
    );
    const run = generateWith(spec, fs, { root: 'r' }, []);
    await expect(run).rejects.toMatchObject({ code: 'validation_failed', messageKey: 'generator.plugins_invalid', params: { count: 3 } });
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/folder "s\.e\.other-name" holds the manifest of "s\.e\.different"/);
    expect(fs.files.has(`r/${MANIFEST_PATH}`)).toBe(false);
  });

  it('carries a plugin’s actions into the composition, and refuses one that takes the id of an app action (A4)', async () => {
    const list = { label: { es: 'Listar', en: 'List' }, kind: 'read', who: { user: true }, risk: 'safe', undone_by: 'nothing' };
    const coupons = manifest('s.e.coupons', { requires: { 's.e.orders': '^1' }, actions: { 'coupons.list_coupons': list } });
    const fs = memoryFileSystem(shop({ 'r/plugins/s.e.coupons/plugin.json': coupons }));
    await generateWith(spec, fs, { root: 'r' }, []);
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain('"coupons.list_coupons": {');
    // app.json's Product is `products.list_products`: a plugin «products» declaring it would be a second one.
    const clash = manifest('s.e.products', { actions: { 'products.list_products': list } });
    const broken = memoryFileSystem(shop({ 'r/plugins/s.e.products/plugin.json': clash }));
    await expect(generateWith(spec, broken, { root: 'r' }, [])).rejects.toThrow(/s\.e\.products declares the action products\.list_products, which is already an action of the app/);
    // A declaration's own problem reads as @solobrand/actions words it.
    const bad = manifest('s.e.coupons', { requires: { 's.e.orders': '^1' }, actions: { 'coupons.list_coupons': { ...list, risk: 'maybe' } } });
    await expect(generateWith(spec, memoryFileSystem(shop({ 'r/plugins/s.e.coupons/plugin.json': bad })), { root: 'r' }, [])).rejects.toThrow(/maybe/);
  });

  it('composes each plugin’s lang/ (Worker and web), and refuses texts that are incomplete or outside the module', async () => {
    const fs = memoryFileSystem(shop());
    await generateWith(spec, fs, { root: 'r' }, []);
    const app = (await fs.read(`r/${APP_COMPOSITION}`)) ?? '';
    expect(app).toContain("import lang_1_es from '../plugins/s.e.coupons/lang/es.json';");
    expect(app).toContain('messages: { es: lang_1_es, en: lang_1_en }');
    const web = (await fs.read(`r/${WEB_COMPOSITION}`)) ?? '';
    expect(web).toContain("import lang_0_en from '../../plugins/s.e.coupons/lang/en.json';");
    expect(web).toContain('entry: web_0, messages: { es: lang_0_es, en: lang_0_en } }');

    const only = memoryFileSystem(shop({ 'r/plugins/s.e.orders/lang/es.json': JSON.stringify({ 'orders.x': 'x' }) }));
    await expect(generateWith(spec, only, { root: 'r' }, [])).rejects.toThrow(/s\.e\.orders has lang\/ in only one language/);
    const outside = memoryFileSystem(shop({ 'r/plugins/s.e.coupons/lang/en.json': JSON.stringify({ 'coupons.title': 'Coupons', 'auth.login': 'Hijack' }) }));
    await expect(generateWith(spec, outside, { root: 'r' }, [])).rejects.toThrow(/auth\.login of s\.e\.coupons must start with coupons\./);
  });

  it('refuses a layer with two entries (web/index.ts and web/index.tsx): which one counts would be a guess', async () => {
    const fs = memoryFileSystem(shop({ 'r/plugins/s.e.coupons/web/index.ts': 'export default {};\n' }));
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/s\.e\.coupons has two entries for one layer \(web\/index\.ts, web\/index\.tsx\)/);
  });

  it('a plugin imports another only through its public entries, and only one it requires', async () => {
    const ok = memoryFileSystem(
      shop({
        'r/plugins/s.e.orders/app/exports.ts': 'export const price = () => 1;\n',
        'r/plugins/s.e.coupons/app/index.ts': "import { price } from '../../s.e.orders/app/exports.js';\nexport default { price };\n",
        'r/plugins/s.e.coupons/web/index.tsx': "export { x } from '../../s.e.orders/shared/index.js';\nexport default {};\n",
      }),
    );
    await expect(generateWith(spec, ok, { root: 'r' }, [])).resolves.toBeDefined();

    const internal = memoryFileSystem(shop({ 'r/plugins/s.e.coupons/app/index.ts': "import { x } from '../../s.e.orders/app/internal/db.js';\nexport default {};\n" }));
    await expect(generateWith(spec, internal, { root: 'r' }, [])).rejects.toThrow(/s\.e\.coupons imports app\/internal\/db\.js of s\.e\.orders: only its app\/exports\.ts/);

    const undeclared = memoryFileSystem(shop({ 'r/plugins/s.e.orders/shared/index.ts': "import type { C } from '../../s.e.coupons/app/exports';\nexport default {};\n" }));
    await expect(generateWith(spec, undeclared, { root: 'r' }, [])).rejects.toThrow(/s\.e\.orders imports s\.e\.coupons without naming it in requires/);
  });

  it('refuses plugins that do not fit the app (resolution)', async () => {
    const fs = memoryFileSystem(shop({ 'r/plugins/s.e.other-app/plugin.json': manifest('s.e.other-app', { targets: { realestate: '*' }, requires: { 's.e.nothing': '*' } }) }));
    await expect(generateWith(spec, fs, { root: 'r' }, [])).rejects.toThrow(/is for realestate, not for ecommerce[\s\S]*requires s\.e\.nothing/);
  });

  it('without a usable package.json the app version is 0.0.0', async () => {
    const files = shop({ 'r/package.json': '{ broken' });
    files['r/plugins/s.e.orders/plugin.json'] = manifest('s.e.orders', { targets: { ecommerce: '*' } });
    files['r/plugins/s.e.coupons/plugin.json'] = manifest('s.e.coupons', { targets: { ecommerce: '*' }, requires: { 's.e.orders': '^1' } });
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
      expect(mod.plugins.messages.es).toEqual({ 'coupons.title': 'Coupons' });
      expect(mod.plugins.plugins.map((p) => p.id)).toEqual(['s.e.orders', 's.e.coupons']);
      expect(mod.plugins.themes.map((t) => t.id)).toEqual(['s.e.aurora']);
      expect(mod.pluginMigrations.map((m) => m.name)).toEqual(['0001_01_01_000100_create_plugin_states_table']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('sb generate --plugins (composeAppPlugins)', () => {
  // A stand-in for app.json's generated code: one file with a hueco.
  const stub: PieceGenerator = {
    name: 'stub',
    generate: (_app, model) => (model === null ? [{ path: 'app/routes/index.ts', contents: '// generated\n// @hueco extra\n// @fin-hueco\nexport {};\n', kind: 'generated', generator: 'stub' }] : []),
  };
  const ROUTES = 'r/app/routes/index.ts';

  it('composes a plugin copied in and touches nothing else, not even a file edited outside its huecos', async () => {
    const base = shop();
    const withoutCoupons = Object.fromEntries(Object.entries(base).filter(([k]) => !k.includes('s.e.coupons')));
    const fs = memoryFileSystem({ ...withoutCoupons, 'r/app.json': JSON.stringify(spec) });
    await generateWith(spec, fs, { root: 'r' }, [stub]);
    const before = parseManifest(await fs.read(`r/${MANIFEST_PATH}`));
    // The client edited the generated file outside its hueco: verify reports it, compose leaves it.
    const edited = `${(await fs.read(ROUTES)) ?? ''}export const mine = 1;\n`;
    await fs.write(ROUTES, edited);
    // SoloBrand's marketplace copies a plugin in.
    for (const [k, v] of Object.entries(base)) if (k.includes('s.e.coupons')) await fs.write(k, v);

    const report = await composeAppPlugins(spec, fs, { root: 'r' });
    expect(report.written).toEqual(expect.arrayContaining([APP_COMPOSITION, WEB_COMPOSITION, MANIFEST_PATH]));
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain("../plugins/s.e.coupons/app/index.js");
    expect(await fs.read(ROUTES)).toBe(edited);
    const after = parseManifest(await fs.read(`r/${MANIFEST_PATH}`));
    expect(after?.files['app/routes/index.ts']).toEqual(before?.files['app/routes/index.ts']);
    expect(after?.spec).toBe(before?.spec);
    // Afterwards the composition is in sync (verify is clean); the client's edit is still caught (guard).
    expect(await verifyWith(fs, 'r', [stub])).toEqual([]);
    expect((await guardWith(fs, 'r', [stub])).map((f) => f.path)).toEqual(['app/routes/index.ts']);
    // Again: nothing to do.
    expect((await composeAppPlugins(spec, fs, { root: 'r' })).written).toEqual([]);
  });

  it('refuses a broken plugin with the same checks as generate, and writes nothing', async () => {
    const fs = memoryFileSystem({ ...shop(), 'r/app.json': JSON.stringify(spec) });
    await generateWith(spec, fs, { root: 'r' }, []);
    const composition = await fs.read(`r/${APP_COMPOSITION}`);
    const manifestText = await fs.read(`r/${MANIFEST_PATH}`);
    await fs.write('r/plugins/s.e.coupons/lang/en.json', JSON.stringify({ 'other.title': 'X' }));
    await expect(composeAppPlugins(spec, fs, { root: 'r' })).rejects.toThrow();
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toBe(composition);
    expect(await fs.read(`r/${MANIFEST_PATH}`)).toBe(manifestText);
  });

  it('needs an app generated once', async () => {
    const fs = memoryFileSystem(shop());
    await expect(composeAppPlugins(spec, fs, { root: 'r' })).rejects.toThrow(/run `sb generate` once first/);
  });

  it('a new app with no model yet: an older composition and manifest move to this generator (sb upgrade)', async () => {
    const fs = memoryFileSystem(shop({ [`r/${MANIFEST_PATH}`]: JSON.stringify({ version: 1, framework: '0.0.1', spec: '', files: {} }) }));
    const fresh = { app: 'ecommerce', models: {} };
    await composeAppPlugins(fresh, fs, { root: 'r' });
    await fs.write(`r/${APP_COMPOSITION}`, ((await fs.read(`r/${APP_COMPOSITION}`)) ?? '').replace(`framework: '${GENERATOR_VERSION}'`, "framework: '0.0.1'"));
    await fs.write(`r/${MANIFEST_PATH}`, ((await fs.read(`r/${MANIFEST_PATH}`)) ?? '').replace(`"framework": "${GENERATOR_VERSION}"`, '"framework": "0.0.1"'));
    const report = await composeAppPlugins(fresh, fs, { root: 'r' });
    expect(report.written).toEqual(expect.arrayContaining([APP_COMPOSITION, MANIFEST_PATH]));
    expect(await fs.read(`r/${APP_COMPOSITION}`)).toContain(`framework: '${GENERATOR_VERSION}'`);
    expect(parseManifest(await fs.read(`r/${MANIFEST_PATH}`))?.framework).toBe(GENERATOR_VERSION);
  });

  it('with models, the manifest framework stays the full generate\'s (compose wrote only the composition)', async () => {
    const fs = memoryFileSystem({ ...shop(), 'r/app.json': JSON.stringify(spec) });
    await generateWith(spec, fs, { root: 'r' }, []);
    await fs.write(`r/${MANIFEST_PATH}`, ((await fs.read(`r/${MANIFEST_PATH}`)) ?? '').replace(`"framework": "${GENERATOR_VERSION}"`, '"framework": "0.0.1"'));
    await composeAppPlugins(spec, fs, { root: 'r' });
    expect(parseManifest(await fs.read(`r/${MANIFEST_PATH}`))?.framework).toBe('0.0.1');
  });

  it('a new app with no model yet (as `sb new` writes it) installs plugins too', async () => {
    const fs = memoryFileSystem(shop({ [`r/${MANIFEST_PATH}`]: JSON.stringify({ version: 1, framework: GENERATOR_VERSION, spec: '', files: {} }) }));
    const report = await composeAppPlugins({ app: 'ecommerce', models: {} }, fs, { root: 'r' });
    expect(report.written).toContain(APP_COMPOSITION);
    await expect(composeAppPlugins({ app: 'Bad Name', models: {} }, fs, { root: 'r' })).rejects.toThrow();
  });
});
