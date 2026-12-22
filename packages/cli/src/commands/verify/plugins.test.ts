import { describe, expect, it } from 'vitest';
import { makeCheckCommand, runVerifyPlugins } from '../generator/index.js';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { pluginFindingText, verifyAppPlugins, verifyPluginsMessages } from './plugins.js';

const FRAMEWORK = '0.1.13';

const manifest = (id: string, patch: Record<string, unknown> = {}): string =>
  JSON.stringify({ id, version: '1.0.0', name: { es: id, en: id }, description: { es: id, en: id }, publisher: 'acme', targets: { '*': '*' }, framework: '>=0.1.0 <1.0.0', ...patch });

const HOST = {
  'host/package.json': JSON.stringify({ name: '@solobrand/host', private: true, host: { team: '1.0.0', i18n: '1.0.0' }, exports: { './team': './team.ts', './i18n': './i18n.ts' } }),
  'host/team.ts': 'export async function requireManager() {}\n',
  'host/i18n.ts': "export { t, currentLocale, useLocale } from '../web/src/i18n.js';\n",
};

function app(files: Record<string, string>): string {
  const cwd = tempDir();
  writeFiles(cwd, { 'app.json': JSON.stringify({ app: 'minimal', models: {} }), 'package.json': JSON.stringify({ version: '0.1.0' }), 'lang/es.json': '{"app.name":"App"}', 'lang/en.json': '{"app.name":"App"}', ...HOST, ...files });
  return cwd;
}

/** A plugin that does everything right: the host, a required plugin's public entry, its texts, its contract. */
const good = {
  'plugins/acme.demo.base/plugin.json': manifest('acme.demo.base', { provides: { 'demo.notes': '1.0.0' } }),
  'plugins/acme.demo.base/app/exports.ts': "import { defineContract } from '@solobrand/plugins';\nexport const notesContract = defineContract<{ list(): string[] }>('demo.notes', '1.0.0');\n",
  'plugins/acme.demo.base/app/index.ts': "import { defineAppPlugin, provide } from '@solobrand/plugins';\nimport { notesContract } from './exports.js';\nexport default defineAppPlugin({ provides: [provide(notesContract, { list: () => [] })] });\n",
  'plugins/acme.demo.notes/plugin.json': manifest('acme.demo.notes', { requires: { 'acme.demo.base': '^1' }, consumes: { 'demo.notes': '^1' }, host: { team: '^1', i18n: '^1' }, events: { emits: ['notes.created'], listens: [] } }),
  'plugins/acme.demo.notes/app/index.ts':
    "import { requireManager } from '@solobrand/host/team';\nimport { notesContract } from '../../acme.demo.base/app/exports.js';\nexport async function run(ctx: any, registry: any, events: any) { await requireManager(ctx); await registry.implementations(notesContract); await events.emit('notes.created', {}); }\n",
  'plugins/acme.demo.notes/web/index.tsx': "import { t } from '@solobrand/host/i18n';\nexport const Title = () => <h1 className=\"text-ink\">{t('notes.title')}{t('app.name')}</h1>;\nexport default {};\n",
  'plugins/acme.demo.notes/lang/es.json': '{"notes.title":"Notas"}',
  'plugins/acme.demo.notes/lang/en.json': '{"notes.title":"Notes"}',
};

const rules = (cwd: string) => verifyAppPlugins(cwd, FRAMEWORK).map((f) => [f.plugin, f.rule, f.key]);

describe('sb verify --plugins', () => {
  it('a plugin that keeps every rule passes, and the command says so', async () => {
    const cwd = app(good);
    expect(verifyAppPlugins(cwd, FRAMEWORK)).toEqual([]);
    const ctx = makeCtx(cwd, [], { plugins: true });
    expect(runVerifyPlugins(ctx, FRAMEWORK)).toBe(0);
    expect(ctx.text()).toContain('(2');
    expect(await makeCheckCommand('verify', async () => []).run(makeCtx(cwd, [], { plugins: true }))).toBe(0);
  });

  it('imports: a bare package, a path out of the plugin, an undeclared plugin, an internal file', () => {
    const cwd = app({
      ...good,
      'plugins/acme.demo.notes/app/bad.ts': [
        "import lodash from 'lodash';",
        "import { x } from '../../../app/services/team.js';",
        "import { y } from '../../acme.demo.other/app/exports.js';",
        "import { z } from '../../acme.demo.base/app/index.js';",
      ].join('\n'),
    });
    expect(rules(cwd)).toEqual([
      ['acme.demo.notes', 'imports', 'verify.plugins.import_bare'],
      ['acme.demo.notes', 'imports', 'verify.plugins.import_outside'],
      ['acme.demo.notes', 'imports', 'verify.plugins.import_undeclared'],
      ['acme.demo.notes', 'imports', 'verify.plugins.import_internal'],
    ]);
  });

  it('host: an undeclared part, an unknown module, a part the app does not provide, a broken facade', () => {
    const cwd = app({
      ...good,
      'plugins/acme.demo.notes/plugin.json': manifest('acme.demo.notes', { requires: { 'acme.demo.base': '^1' }, consumes: { 'demo.notes': '^1' }, host: { team: '^1', i18n: '^1', media: '^1' }, events: { emits: ['notes.created'], listens: [] } }),
      'plugins/acme.demo.notes/app/more.ts': "import { api } from '@solobrand/host/api';\nimport x from '@solobrand/host/payroll';\n",
      'host/team.ts': 'export const nothing = 1;\n',
    });
    expect(rules(cwd)).toEqual([
      ['app', 'host', 'plugins.host.missing_names'],
      ['acme.demo.notes', 'host', 'plugins.resolve.host_missing'],
      ['acme.demo.notes', 'host', 'verify.plugins.host_undeclared'],
      ['acme.demo.notes', 'host', 'verify.plugins.host_unknown'],
    ]);
  });

  it('manifest and lang: id ≠ folder, another app, texts in one language or outside the module', () => {
    const cwd = app({
      'plugins/acme.demo.x/plugin.json': manifest('acme.demo.y'),
      'plugins/acme.demo.shop/plugin.json': manifest('acme.demo.shop', { targets: { ecommerce: '^1' } }),
      'plugins/acme.demo.shop/lang/es.json': '{"shop.a":"A","other.b":"B"}',
      'plugins/acme.demo.shop/lang/en.json': '{"shop.a":"A"}',
    });
    expect(rules(cwd)).toEqual([
      ['acme.demo.x', 'manifest', 'plugins.manifest.folder_mismatch'],
      ['acme.demo.shop', 'manifest', 'plugins.resolve.wrong_app'],
      ['acme.demo.shop', 'lang', 'plugins.lang.missing'],
      ['acme.demo.shop', 'lang', 'plugins.lang.prefix'],
    ]);
  });

  it('contracts, events, tokens and texts', () => {
    const cwd = app({
      ...good,
      'plugins/acme.demo.notes/plugin.json': manifest('acme.demo.notes', { requires: { 'acme.demo.base': '^1' }, host: { team: '^1', i18n: '^1' }, provides: { 'demo.ghost': '1.0.0' } }),
      'plugins/acme.demo.notes/web/index.tsx': "import { t } from '@solobrand/host/i18n';\nexport const A = () => <p className=\"bg-red-500 dark:bg-black\">{t('notes.nope')}</p>;\n// token-exempt: a photo viewer is always dark\nexport const B = () => <div className=\"bg-black\" />;\nexport default {};\n",
    });
    expect(rules(cwd)).toEqual([
      ['acme.demo.notes', 'contracts', 'verify.plugins.consume_undeclared'],
      ['acme.demo.notes', 'events', 'verify.plugins.emit_undeclared'],
      ['acme.demo.notes', 'tokens', 'verify.plugins.token'],
      ['acme.demo.notes', 'tokens', 'verify.plugins.token'],
      ['acme.demo.notes', 'texts', 'verify.plugins.text_missing'],
      ['acme.demo.notes', 'texts', 'verify.plugins.text_missing'],
      ['acme.demo.notes', 'contracts', 'verify.plugins.provides_undefined'],
    ]);
  });

  it('every finding reads in es and en, and the command exits 1', () => {
    const cwd = app({ ...good, 'plugins/acme.demo.notes/app/bad.ts': "import lodash from 'lodash';\n" });
    const [f] = verifyAppPlugins(cwd, FRAMEWORK);
    expect(f && pluginFindingText(f, 'es')).toContain('un plugin sólo importa');
    expect(f && pluginFindingText(f, 'en')).toContain('a plugin only imports');
    // A plugin's actions are checked by @solobrand/actions: their keys are translated too (0.2.2).
    const spec = { plugin: 'acme.x', rule: 'manifest' as const, where: 'plugins/acme.x/plugin.json', key: 'actions.spec.record', params: {} };
    expect(pluginFindingText(spec, 'es')).toBe('record nombra un modelo en PascalCase.');
    expect(pluginFindingText(spec, 'en')).toBe('record names a model in PascalCase.');
    expect(Object.keys(verifyPluginsMessages.es).sort()).toEqual(Object.keys(verifyPluginsMessages.en).sort());
    expect(runVerifyPlugins(makeCtx(cwd, [], { plugins: true }), FRAMEWORK)).toBe(1);
  });
});

describe('sb verify --plugins: services (P24-113)', () => {
  it('through pluginServices and declared: clean; undeclared, or the platform client directly: findings', () => {
    const ok = app({
      'plugins/acme.demo.ai/plugin.json': manifest('acme.demo.ai', { services: ['ai.chat'] }),
      'plugins/acme.demo.ai/app/index.ts': "import { pluginServices } from '@solobrand/plugins/services';\nexport async function ask(ctx: any) { await pluginServices(ctx.container, 'acme.demo.ai').call('operations.get', {}); return pluginServices(ctx.container, 'acme.demo.ai').call<{ text: string }>('ai.chat', {}); }\n",
    });
    expect(rules(ok)).toEqual([]); // operations.get is free once it declares any service
    const bad = app({
      'plugins/acme.demo.ai/plugin.json': manifest('acme.demo.ai', { services: ['ai.chat'] }),
      'plugins/acme.demo.ai/app/index.ts':
        "import { pluginServices } from '@solobrand/plugins/services';\nimport { platformToken } from '@solobrand/platform';\nexport async function ask(ctx: any) {\n  await pluginServices(ctx.container, 'acme.demo.ai').call('ai.image', {});\n  return ctx.container.make(platformToken).services.call('ai.chat', {});\n}\n",
    });
    expect(rules(bad)).toEqual([
      ['acme.demo.ai', 'services', 'verify.plugins.services_direct'],
      ['acme.demo.ai', 'services', 'verify.plugins.services_direct'],
      ['acme.demo.ai', 'services', 'verify.plugins.service_undeclared'],
    ]);
    const where = verifyAppPlugins(bad, FRAMEWORK).map((f) => f.where);
    expect(where).toContain('plugins/acme.demo.ai/app/index.ts:4');
  });
});
