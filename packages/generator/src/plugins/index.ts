/**
 * App plugins and themes (plugin@1, theme@1 — `@solobrand/plugins`), as the generator sees
 * them: folders on disk. Not to be confused with the generator's own piece "plugins".
 *
 *   plugins/<id>/plugin.json   app/index.ts  web/index.ts(x)  shared/index.ts  migrations/index.ts
 *   themes/<id>/theme.json     web/index.ts(x)  shared/index.ts
 *
 * `discoverAppPlugins` reads them; `appPluginsPiece` writes the composition, one file per
 * layer that some plugin or theme has (`app/` always, once the app has any):
 *
 *   app/plugins.generated.ts        definePlugins({ context, plugins, themes }) + pluginMigrations
 *   web/src/plugins.generated.ts    webPlugins: [{ id, kind, entry }]
 *   shared/plugins.generated.ts     sharedPlugins: [{ id, kind, entry }]
 *
 * The files are `generated` (no huecos): `sb guard` refuses a hand edit; `sb generate` rewrites them.
 */
import { AppError } from '@solobrand/core';
import { parsePluginManifest, parseThemeManifest, pluginsMessages, resolvePlugins, type ManifestIssue, type PluginManifest, type ThemeManifest } from '@solobrand/plugins';
import type { AppSpec, FileSystem, GeneratedFile, PieceGenerator } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { GENERATOR_VERSION } from '../manifest/version.js';
import { renderMessage } from '../spec/messages.js';

export const APP_COMPOSITION = 'app/plugins.generated.ts';
export const WEB_COMPOSITION = 'web/src/plugins.generated.ts';
export const SHARED_COMPOSITION = 'shared/plugins.generated.ts';
export const COMPOSITION_FILES: readonly string[] = [APP_COMPOSITION, SHARED_COMPOSITION, WEB_COMPOSITION];

type Layer = 'app' | 'web' | 'shared' | 'migrations';

interface Discovered<M> {
  readonly folder: string;
  readonly manifest: M;
  /** Layer → the module path to import, relative to the app root, without extension. */
  readonly layers: Partial<Record<Layer, string>>;
}

export interface DiscoveredPlugins {
  readonly plugins: readonly Discovered<PluginManifest>[];
  readonly themes: readonly Discovered<ThemeManifest>[];
  /** The app's package.json version (`0.0.0` without one). */
  readonly appVersion: string;
}

const LAYER_FILES: Readonly<Record<Layer, readonly string[]>> = {
  app: ['app/index.ts'],
  web: ['web/index.ts', 'web/index.tsx'],
  shared: ['shared/index.ts'],
  migrations: ['migrations/index.ts'],
};

function render(issue: ManifestIssue): string {
  const template = (pluginsMessages.en as Record<string, string>)[issue.key] ?? issue.key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (issue.params && name in issue.params ? String(issue.params[name]) : whole));
}

function pluginsError(issues: readonly ManifestIssue[]): AppError {
  const errors: Record<string, string[]> = {};
  for (const i of issues) Object.defineProperty(errors, i.path || '/', { value: [...(errors[i.path || '/'] ?? []), i.key], enumerable: true, writable: true, configurable: true });
  const error = new AppError('validation_failed', 'generator.plugins_invalid', { params: { count: issues.length }, errors });
  error.message = [renderMessage('generator.plugins_invalid', { count: issues.length }), ...issues.map((i) => `  - ${render(i)}`)].join('\n');
  return error;
}

async function scan<M extends { id: string }>(
  fs: FileSystem,
  root: string,
  dir: 'plugins' | 'themes',
  file: string,
  parse: (json: unknown) => { ok: true; manifest: M } | { ok: false; issues: readonly ManifestIssue[] },
  issues: ManifestIssue[],
): Promise<Discovered<M>[]> {
  const files = new Set(await listFiles(fs, root, dir));
  const folders = [...files].map((f) => f.split('/')).filter((p) => p.length === 3 && p[2] === file).map((p) => p[1] ?? '').sort();
  const out: Discovered<M>[] = [];
  for (const folder of folders) {
    const where = `${dir}/${folder}/${file}`;
    const text = await fs.read(joinPath(root, where));
    let json: unknown;
    try {
      json = JSON.parse(text ?? '');
    } catch {
      issues.push({ path: where, key: 'plugins.manifest.unreadable' });
      continue;
    }
    const r = parse(json);
    if (!r.ok) {
      issues.push(...r.issues.map((i) => ({ ...i, path: `${where}${i.path ? `#${i.path}` : ''}` })));
      continue;
    }
    if (r.manifest.id !== folder) {
      issues.push({ path: where, key: 'plugins.manifest.folder_mismatch', params: { folder, id: r.manifest.id } });
      continue;
    }
    const layers: Partial<Record<Layer, string>> = {};
    for (const [layer, candidates] of Object.entries(LAYER_FILES) as [Layer, readonly string[]][]) {
      const hit = candidates.find((c) => files.has(`${dir}/${folder}/${c}`));
      if (hit !== undefined) layers[layer] = `${dir}/${folder}/${hit.replace(/\.tsx?$/, '')}`;
    }
    out.push({ folder, manifest: r.manifest, layers });
  }
  return out;
}

/** Reads every plugin and theme of the app. Throws `generator.plugins_invalid` with every problem. */
export async function discoverAppPlugins(fs: FileSystem, root: string): Promise<DiscoveredPlugins> {
  const issues: ManifestIssue[] = [];
  const plugins = await scan(fs, root, 'plugins', 'plugin.json', parsePluginManifest, issues);
  const themes = await scan(fs, root, 'themes', 'theme.json', parseThemeManifest, issues);
  if (issues.length > 0) throw pluginsError(issues);
  let appVersion = '0.0.0';
  const pkg = await fs.read(joinPath(root, 'package.json'));
  if (pkg !== null) {
    try {
      const v = (JSON.parse(pkg) as { version?: unknown }).version;
      if (typeof v === 'string' && v !== '') appVersion = v;
    } catch {
      // a broken package.json is `sb doctor`'s business; the composition uses 0.0.0
    }
  }
  return { plugins, themes, appVersion };
}

/** `from` (a root-relative file) → `to` (a root-relative module), as an import specifier ending in `.js`. */
function specifier(from: string, to: string): string {
  const up = from.split('/').length - 1;
  return `${'../'.repeat(up)}${to}.js`;
}

const HEADER = '// Generated by @solobrand/generator from plugins/*/plugin.json and themes/*/theme.json.\n// Do not edit: install or remove a plugin folder and run `sb generate`.\n';

function json(value: unknown, indent: string): string {
  return JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
}

function layerFile(path: string, exportName: string, layer: 'web' | 'shared', d: DiscoveredPlugins): GeneratedFile | null {
  const entries = [...d.plugins.map((p) => ({ kind: 'plugin', ...p })), ...d.themes.map((t) => ({ kind: 'theme', ...t }))].filter((e) => e.layers[layer] !== undefined);
  if (entries.length === 0) return null;
  const imports = entries.map((e, i) => `import ${layer}_${i} from '${specifier(path, e.layers[layer] ?? '')}';`);
  const items = entries.map((e, i) => `  { id: '${e.manifest.id}', kind: '${e.kind}', entry: ${layer}_${i} },`);
  const contents = `${HEADER}${imports.join('\n')}\n\nexport const ${exportName} = [\n${items.join('\n')}\n] as const;\n`;
  return { path, contents, kind: 'generated', generator: 'plugins' };
}

/** The piece that writes the composition, from what `discoverAppPlugins` found. */
export function appPluginsPiece(d: DiscoveredPlugins): PieceGenerator {
  return {
    name: 'plugins',
    generate(app: AppSpec, model) {
      if (model !== null) return [];
      const resolution = resolvePlugins(
        d.plugins.map((p) => p.manifest),
        d.themes.map((t) => t.manifest),
        { app: app.app, appVersion: d.appVersion, framework: GENERATOR_VERSION },
      );
      if (!resolution.ok) throw pluginsError(resolution.issues);
      const byId = new Map(d.plugins.map((p) => [p.manifest.id, p]));
      const ordered = resolution.order.map((id) => byId.get(id)).filter((p): p is Discovered<PluginManifest> => p !== undefined);

      const imports: string[] = [];
      const items: string[] = [];
      ordered.forEach((p, i) => {
        const parts = [`manifest: ${json(p.manifest, '      ')}`];
        if (p.layers.app !== undefined) {
          imports.push(`import app_${i} from '${specifier(APP_COMPOSITION, p.layers.app)}';`);
          parts.push(`app: app_${i}`);
        }
        if (p.layers.migrations !== undefined) {
          imports.push(`import { migrations as migrations_${i} } from '${specifier(APP_COMPOSITION, p.layers.migrations)}';`);
          parts.push(`migrations: migrations_${i}`);
        }
        items.push(`    {\n      ${parts.join(',\n      ')},\n    },`);
      });
      const themes = d.themes.map((t) => `    { manifest: ${json(t.manifest, '    ')} },`);
      const context = `{ app: '${app.app}', appVersion: '${d.appVersion}', framework: '${GENERATOR_VERSION}' }`;
      const appFile: GeneratedFile = {
        path: APP_COMPOSITION,
        kind: 'generated',
        generator: 'plugins',
        contents:
          `${HEADER}import { definePlugins } from '@solobrand/plugins';\n${imports.length > 0 ? `${imports.join('\n')}\n` : ''}\n` +
          `export const plugins = definePlugins({\n  context: ${context},\n  plugins: [${items.length > 0 ? `\n${items.join('\n')}\n  ` : ''}],\n  themes: [${themes.length > 0 ? `\n${themes.join('\n')}\n  ` : ''}],\n});\n\n` +
          `/** The plugin states table and every plugin's migrations: spread them into database/migrations/index.ts \`allMigrations\`. */\nexport const pluginMigrations = plugins.migrations;\n`,
      };
      const ordered2: DiscoveredPlugins = { ...d, plugins: ordered };
      return [appFile, layerFile(WEB_COMPOSITION, 'webPlugins', 'web', ordered2), layerFile(SHARED_COMPOSITION, 'sharedPlugins', 'shared', ordered2)].filter((f): f is GeneratedFile => f !== null);
    },
  };
}
