import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePluginManifest, parseThemeManifest } from '@solobrand/plugins';
import { GENERATOR_VERSION } from '@solobrand/generator';
import { describe, expect, it } from 'vitest';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { makePluginCommand, pluginFiles } from './plugin.js';

const DATABASE = `import type { Migration } from '@solobrand/db';
import { migrations } from './migrations/index.js';

export const allMigrations: readonly Migration[] = [...migrations];
`;

function app(extra: Record<string, string> = {}): string {
  const cwd = tempDir();
  writeFiles(cwd, { 'app.json': JSON.stringify({ app: 'tienda', models: {} }), 'package.json': JSON.stringify({ version: '1.4.2' }), 'database/index.ts': DATABASE, ...extra });
  return cwd;
}

const read = (cwd: string, path: string) => readFileSync(join(cwd, path), 'utf8');

describe('sb make:plugin / make:theme', () => {
  it('writes a valid plugin for this app and wires the plugin migrations once', async () => {
    const cwd = app();
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['acme.tienda.tarjetas-regalo']))).toBe(0);
    const manifest = JSON.parse(read(cwd, 'plugins/acme.tienda.tarjetas-regalo/plugin.json')) as unknown;
    const parsed = parsePluginManifest(manifest);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.manifest.targets).toEqual({ tienda: '^1.4' });
      expect(parsed.manifest.framework).toBe(`^${GENERATOR_VERSION.split('.').slice(0, 2).join('.')}`);
      expect(parsed.manifest.permissions).toEqual(['tarjetas-regalo.view', 'tarjetas-regalo.manage']);
      expect(parsed.manifest.name.es).toBe('Tarjetas Regalo');
      expect(parsed.manifest.publisher).toBe('acme');
    }
    expect(read(cwd, 'plugins/acme.tienda.tarjetas-regalo/app/index.ts')).toContain("router.get('/api/tarjetas-regalo'");
    expect(read(cwd, 'plugins/acme.tienda.tarjetas-regalo/migrations/index.ts')).toContain('tarjetas_regalo_');
    const db = read(cwd, 'database/index.ts');
    expect(db).toContain("import { pluginMigrations } from '../app/plugins.generated.js';");
    expect(db).toContain('[...migrations, ...pluginMigrations];');

    // a second plugin does not wire twice
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['acme.tienda.cupones']))).toBe(0);
    expect(read(cwd, 'database/index.ts').match(/pluginMigrations/g)).toHaveLength(2);
  });

  it('writes a valid theme', async () => {
    const cwd = app();
    expect(await makePluginCommand('theme').run(makeCtx(cwd, ['acme.tienda.aurora']))).toBe(0);
    expect(parseThemeManifest(JSON.parse(read(cwd, 'themes/acme.tienda.aurora/theme.json')) as unknown).ok).toBe(true);
    expect(read(cwd, 'database/index.ts')).toBe(DATABASE);
  });

  it('refuses a bad id, a folder without app.json, an existing plugin', async () => {
    const cwd = app();
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['cupones']))).toBe(2);
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, []))).toBe(2);
    expect(await makePluginCommand('plugin').run(makeCtx(tempDir(), ['acme.tienda.cupones']))).toBe(1);
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['acme.tienda.cupones']))).toBe(0);
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['acme.tienda.cupones']))).toBe(1);
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['acme.tienda.cupones'], { force: true }))).toBe(0);
  });

  it('without a version or a database list it still writes the plugin', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'app.json': JSON.stringify({ app: 'tienda', models: {} }), 'package.json': '{ broken' });
    expect(await makePluginCommand('plugin').run(makeCtx(cwd, ['acme.tienda.cupones']))).toBe(0);
    expect(JSON.parse(read(cwd, 'plugins/acme.tienda.cupones/plugin.json'))).toMatchObject({ targets: { tienda: '*' } });
    const odd = app({ 'database/index.ts': 'export const somethingElse = 1;\n' });
    expect(await makePluginCommand('plugin').run(makeCtx(odd, ['acme.tienda.cupones']))).toBe(0);
    expect(read(odd, 'database/index.ts')).toBe('export const somethingElse = 1;\n');
  });

  it('pluginFiles is pure', () => {
    expect(Object.keys(pluginFiles('plugin', 'a.b.c', 'b', '1.0.0')).sort()).toEqual([
      'plugins/a.b.c/app/index.ts',
      'plugins/a.b.c/lang/en.json',
      'plugins/a.b.c/lang/es.json',
      'plugins/a.b.c/migrations/index.ts',
      'plugins/a.b.c/plugin.json',
      'plugins/a.b.c/web/index.tsx',
    ]);
  });
});
