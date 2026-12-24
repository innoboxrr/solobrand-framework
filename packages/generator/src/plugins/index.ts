/**
 * App plugins and themes (plugin@1, theme@1 — `@solobrand/plugins`), as the generator sees
 * them: folders on disk. Not to be confused with the generator's own piece "plugins".
 *
 *   plugins/<id>/plugin.json   app/index.ts  web/index.ts(x)  shared/index.ts  migrations/index.ts  lang/{es,en}.json
 *   themes/<id>/theme.json     web/index.ts(x)  shared/index.ts  lang/{es,en}.json
 *
 * Its `lang/` goes into the composition (Worker and web): the app never wires a plugin's texts.
 *
 * `discoverAppPlugins` reads them; `appPluginsPiece` writes the composition, one file per
 * layer that some plugin or theme has (`app/` always, once the app has any):
 *
 *   app/plugins.generated.ts        definePlugins({ context, plugins, themes }) + pluginMigrations
 *   web/src/plugins.generated.ts    webPlugins: [{ id, kind, entry }]   (always: the panel imports it)
 *   shared/plugins.generated.ts     sharedPlugins: [{ id, kind, entry }]
 *
 * The files are `generated` (no huecos): `sb guard` refuses a hand edit; `sb generate` rewrites them.
 */
import { AppError } from '@solobrand/core';
import { HOST_PACKAGE, HOST_PARTS, checkPluginMessages, hostPartOfModule, middlewareUses, missingHostExports, missingMiddleware, parseHostDeclaration, parsePluginManifest, parseThemeManifest, pluginsMessages, resolvePlugins, type ManifestIssue, type PluginManifest, type ThemeManifest } from '@solobrand/plugins';
import { actionsMessages } from '@solobrand/actions';
import type { AppSpec, FileSystem, GeneratedFile, PieceGenerator } from '../contracts.js';
import { crudActionIds } from '../pieces/backend/action-ids.js';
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
  /** Its `lang/es.json` and `lang/en.json` (root-relative), when it has texts. */
  readonly lang?: { readonly es: string; readonly en: string };
}

export interface DiscoveredPlugins {
  readonly plugins: readonly Discovered<PluginManifest>[];
  readonly themes: readonly Discovered<ThemeManifest>[];
  /** The app's package.json version (`0.0.0` without one). */
  readonly appVersion: string;
  /** The host parts the app provides (`host/package.json` → `host`): part → version. Empty without `host/`. */
  readonly host: Readonly<Record<string, string>>;
  /** Some plugin's routes name middleware only the app can have (P24-325): the composition carries its kernel. */
  readonly asksApp: boolean;
}

const LAYER_FILES: Readonly<Record<Layer, readonly string[]>> = {
  app: ['app/index.ts'],
  web: ['web/index.ts', 'web/index.tsx'],
  shared: ['shared/index.ts'],
  migrations: ['migrations/index.ts'],
};

function render(issue: ManifestIssue): string {
  // A plugin action's own problems carry @solobrand/actions' keys (`actions.spec.*`).
  const template = (pluginsMessages.en as Record<string, string>)[issue.key] ?? (actionsMessages.en as Record<string, string>)[issue.key] ?? issue.key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (issue.params && name in issue.params ? String(issue.params[name]) : whole));
}

function pluginsError(issues: readonly ManifestIssue[]): AppError {
  const errors: Record<string, string[]> = {};
  for (const i of issues) Object.defineProperty(errors, i.path || '/', { value: [...(errors[i.path || '/'] ?? []), i.key], enumerable: true, writable: true, configurable: true });
  const error = new AppError('validation_failed', 'generator.plugins_invalid', { params: { count: issues.length }, errors });
  error.message = [renderMessage('generator.plugins_invalid', { count: issues.length }), ...issues.map((i) => `  - ${/^plugins\/.*:\d+$/.test(i.path) ? `${i.path}  ` : ''}${render(i)}`)].join('\n');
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
      const hits = candidates.filter((c) => files.has(`${dir}/${folder}/${c}`));
      // web/index.ts and web/index.tsx together: which one is the entry would be a guess.
      if (hits.length > 1) issues.push({ path: `${dir}/${folder}`, key: 'plugins.manifest.ambiguous_entry', params: { id: r.manifest.id, files: hits.join(', ') } });
      const hit = hits[0];
      if (hit !== undefined) layers[layer] = `${dir}/${folder}/${hit.replace(/\.tsx?$/, '')}`;
    }
    const es = `${dir}/${folder}/lang/es.json`;
    const en = `${dir}/${folder}/lang/en.json`;
    let lang: { es: string; en: string } | undefined;
    if (files.has(es) || files.has(en)) {
      const read = async (f: string): Promise<unknown> => {
        try {
          return JSON.parse((await fs.read(joinPath(root, f))) ?? 'null') as unknown;
        } catch {
          return null;
        }
      };
      const found = checkPluginMessages(r.manifest.id, { es: files.has(es) ? await read(es) : null, en: files.has(en) ? await read(en) : null });
      if (found.length > 0) {
        issues.push(...found.map((i) => ({ ...i, path: `${dir}/${folder}/lang` })));
        continue;
      }
      lang = { es, en };
    }
    out.push({ folder, manifest: r.manifest, layers, ...(lang === undefined ? {} : { lang }) });
  }
  return out;
}

/**
 * What one plugin may import from another (P24-128): only its public entries —
 * `app/exports.ts` (the Worker side), `web/index` and `shared/index` — and only from a plugin it
 * names in `requires` (so the other is installed, in a fitting version, and active first). Its
 * internal files stay internal: an update can move them without breaking anyone.
 */
export const PUBLIC_ENTRIES: readonly string[] = ['app/exports', 'web/index', 'shared/index'];

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g;

/** `dir` (root-relative) + a relative specifier → the root-relative path, or null when it leaves the root. */
function resolveRelative(dir: string, spec: string): string | null {
  const parts = dir === '' ? [] : dir.split('/');
  for (const seg of spec.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

async function checkCrossImports(fs: FileSystem, root: string, entries: readonly (Discovered<PluginManifest> | Discovered<ThemeManifest>)[]): Promise<ManifestIssue[]> {
  const issues: ManifestIssue[] = [];
  for (const dir of ['plugins', 'themes'] as const) {
    for (const file of await listFiles(fs, root, dir)) {
      if (!/\.(ts|tsx|mts)$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
      const [, folder] = file.split('/');
      const owner = entries.find((e) => e.folder === folder && ('requires' in e.manifest) === (dir === 'plugins'));
      if (owner === undefined) continue;
      const text = (await fs.read(joinPath(root, file))) ?? '';
      const fileDir = file.slice(0, file.lastIndexOf('/'));
      for (const m of text.matchAll(IMPORT)) {
        const spec = m[2] ?? '';
        if (spec === HOST_PACKAGE || spec.startsWith(`${HOST_PACKAGE}/`)) {
          const module = spec.slice(HOST_PACKAGE.length + 1);
          const part = hostPartOfModule(module);
          const declared = owner.manifest.host ?? {};
          if (part === null) issues.push({ path: file, key: 'plugins.compose.unknown_host_module', params: { id: owner.manifest.id, module: spec } });
          else if (!(part in declared)) issues.push({ path: file, key: 'plugins.compose.undeclared_host', params: { id: owner.manifest.id, part, module: spec } });
          continue;
        }
        if (!spec.startsWith('.')) continue;
        const target = resolveRelative(fileDir, spec);
        if (target === null) continue;
        const [area, other, ...rest] = target.split('/');
        if ((area !== 'plugins' && area !== 'themes') || other === undefined || other === folder) continue;
        const entry = rest.join('/').replace(/\.(js|ts|tsx|mjs)$/, '');
        const requires = 'requires' in owner.manifest ? owner.manifest.requires : {};
        if (!(other in requires)) issues.push({ path: file, key: 'plugins.compose.undeclared_import', params: { id: owner.manifest.id, other } });
        else if (!PUBLIC_ENTRIES.includes(entry)) issues.push({ path: file, key: 'plugins.compose.internal_import', params: { id: owner.manifest.id, other, file: rest.join('/') } });
      }
    }
  }
  return issues;
}

const SERVER_CODE = /\.(?:ts|tsx|mts|js|mjs)$/;
const NOT_APP_CODE = /\.(?:test|generated)\.[a-z]+$/;

/** A plugin's routes that name middleware nobody has here (P24-325, @solobrand/plugins limits.ts). */
async function checkMiddleware(fs: FileSystem, root: string, plugins: readonly Discovered<PluginManifest>[], issues: ManifestIssue[]): Promise<boolean> {
  if (plugins.length === 0) return false;
  const read = async (dir: string): Promise<{ path: string; source: string }[]> => {
    const out: { path: string; source: string }[] = [];
    for (const path of await listFiles(fs, root, dir)) if (SERVER_CODE.test(path) && !NOT_APP_CODE.test(path)) out.push({ path, source: (await fs.read(joinPath(root, path))) ?? '' });
    return out;
  };
  const appCode = [...(await read('app')), ...(await read('bootstrap')), ...(await read('src'))].map((f) => f.source);
  let asksApp = false;
  for (const p of plugins) {
    const code = await read(`plugins/${p.folder}/app`);
    issues.push(...missingMiddleware(p.manifest, code, appCode));
    // What no app at all would leave missing is the framework's or its own; a name nobody can read may be the app's.
    if (missingMiddleware(p.manifest, code, []).length > 0 || code.some((c) => middlewareUses(c.source).some((u) => u.name === null))) asksApp = true;
  }
  return asksApp;
}

/** Reads every plugin and theme of the app. Throws `generator.plugins_invalid` with every problem. */
export async function discoverAppPlugins(fs: FileSystem, root: string): Promise<DiscoveredPlugins> {
  const issues: ManifestIssue[] = [];
  const plugins = await scan(fs, root, 'plugins', 'plugin.json', parsePluginManifest, issues);
  const themes = await scan(fs, root, 'themes', 'theme.json', parseThemeManifest, issues);
  let asksApp = false;
  if (issues.length === 0) {
    issues.push(...(await checkCrossImports(fs, root, [...plugins, ...themes])));
    asksApp = await checkMiddleware(fs, root, plugins, issues);
  }
  const host = await readHost(fs, root, issues);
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
  return { plugins, themes, appVersion, host, asksApp };
}

/**
 * The host the app provides: `host/package.json` (none ⇒ no part). Every declared part must point
 * at existing files that export what the part promises.
 */
async function readHost(fs: FileSystem, root: string, issues: ManifestIssue[]): Promise<Record<string, string>> {
  const text = await fs.read(joinPath(root, 'host/package.json'));
  if (text === null) return {};
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    issues.push({ path: 'host/package.json', key: 'plugins.manifest.unreadable' });
    return {};
  }
  const r = parseHostDeclaration(json);
  if (!r.ok) {
    issues.push(...r.issues);
    return {};
  }
  for (const part of Object.keys(r.declaration.parts) as (keyof typeof HOST_PARTS)[]) {
    for (const module of Object.keys(HOST_PARTS[part].modules)) {
      const file = `host/${(r.declaration.exports[module] ?? '').slice(2)}`;
      const source = await fs.read(joinPath(root, file));
      if (source === null) {
        issues.push({ path: file, key: 'plugins.host.missing_file', params: { module, file } });
        continue;
      }
      const missing = missingHostExports(module, source, r.declaration.parts[part]);
      if (missing.length > 0) issues.push({ path: file, key: 'plugins.host.missing_names', params: { module, names: missing.join(', ') } });
    }
  }
  return { ...r.declaration.parts };
}

/** `from` (a root-relative file) → `to` (a root-relative module), as an import specifier ending in `.js`. */
function specifier(from: string, to: string): string {
  const up = from.split('/').length - 1;
  return `${'../'.repeat(up)}${to}.js`;
}

const HEADER = '// Generated by @solobrand/generator from plugins/*/plugin.json and themes/*/theme.json.\n// Do not edit: install or remove a plugin folder and run `sb generate`.\n';

/** For the cron (P24-325). Imported when asked, never at load: the kernel imports this file. */
const KERNEL = "  // Some plugin's routes name middleware of this app: the cron asks the kernel whether it is there before running its tasks.\n  kernel: async (env) => (await import('./kernel.js')).kernel(env),\n";

function json(value: unknown, indent: string): string {
  return JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
}

/** `from` (a root-relative file) → `to` (a root-relative JSON file), as an import specifier. */
function jsonSpecifier(from: string, to: string): string {
  return `${'../'.repeat(from.split('/').length - 1)}${to}`;
}

/** Imports for an entry's texts, and the `{ es, en }` expression for them. */
function langImports(path: string, prefix: string, lang: { es: string; en: string } | undefined, imports: string[]): string | null {
  if (lang === undefined) return null;
  imports.push(`import ${prefix}_es from '${jsonSpecifier(path, lang.es)}';`, `import ${prefix}_en from '${jsonSpecifier(path, lang.en)}';`);
  return `{ es: ${prefix}_es, en: ${prefix}_en }`;
}

function layerFile(path: string, exportName: string, layer: 'web' | 'shared', d: DiscoveredPlugins): GeneratedFile | null {
  const entries = [...d.plugins.map((p) => ({ kind: 'plugin', ...p })), ...d.themes.map((t) => ({ kind: 'theme', ...t }))].filter((e) => e.layers[layer] !== undefined);
  // The web composition always exists (the app's panel imports it); the shared one only when used.
  if (entries.length === 0 && layer === 'shared') return null;
  const imports: string[] = [];
  // The web layer carries each entry's texts too (shared code shows none).
  const items = entries.map((e, i) => {
    imports.push(`import ${layer}_${i} from '${specifier(path, e.layers[layer] ?? '')}';`);
    const messages = layer === 'web' ? langImports(path, `lang_${i}`, e.lang, imports) : null;
    return `  { id: '${e.manifest.id}', kind: '${e.kind}', entry: ${layer}_${i}${messages === null ? '' : `, messages: ${messages}`} },`;
  });
  const contents =
    entries.length === 0
      ? `${HEADER}\n/** No plugin or theme has a ${layer} half yet. */\nexport const ${exportName}: readonly { readonly id: string; readonly kind: 'plugin' | 'theme'; readonly entry: unknown; readonly messages?: { readonly es: Readonly<Record<string, string>>; readonly en: Readonly<Record<string, string>> } }[] = [];\n`
      : `${HEADER}${imports.join('\n')}\n\nexport const ${exportName} = [\n${items.join('\n')}\n] as const;\n`;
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
        { app: app.app, appVersion: d.appVersion, framework: GENERATOR_VERSION, host: d.host },
      );
      if (!resolution.ok) throw pluginsError(resolution.issues);
      // One catalog per app: a plugin action may not take the id of one of the app's own (A4).
      const appActions = new Set([...crudActionIds(app).keys(), ...Object.keys(app.actions ?? {})]);
      const clashes = d.plugins.flatMap((p) =>
        Object.keys(p.manifest.actions ?? {})
          .filter((action) => appActions.has(action))
          .map((action): ManifestIssue => ({ path: `plugins/${p.folder}/plugin.json#actions.${action}`, key: 'plugins.compose.action_app', params: { id: p.manifest.id, action } })),
      );
      if (clashes.length > 0) throw pluginsError(clashes);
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
        const messages = langImports(APP_COMPOSITION, `lang_${i}`, p.lang, imports);
        if (messages !== null) parts.push(`messages: ${messages}`);
        items.push(`    {\n      ${parts.join(',\n      ')},\n    },`);
      });
      const themes = d.themes.map((t, i) => {
        const messages = langImports(APP_COMPOSITION, `theme_lang_${i}`, t.lang, imports);
        return `    { manifest: ${json(t.manifest, '    ')}${messages === null ? '' : `, messages: ${messages}`} },`;
      });
      const currencyImport = d.host['currency'] !== undefined ? `import { currencies } from '${HOST_PACKAGE}/currency';\n` : '';
      const hostParts = Object.entries(d.host).map(([part, version]) => `${/^[A-Za-z_$][\w$]*$/.test(part) ? part : `'${part}'`}: '${version}'`);
      const host = hostParts.length > 0 ? `, host: { ${hostParts.join(', ')} }` : '';
      const context = `{ app: '${app.app}', appVersion: '${d.appVersion}', framework: '${GENERATOR_VERSION}'${host} }`;
      const appFile: GeneratedFile = {
        path: APP_COMPOSITION,
        kind: 'generated',
        generator: 'plugins',
        contents:
          `${HEADER}import { definePlugins, type HostCurrency } from '@solobrand/plugins';\n${currencyImport}${imports.length > 0 ? `${imports.join('\n')}\n` : ''}\n` +
          `export const plugins = definePlugins({\n  context: ${context},\n  plugins: [${items.length > 0 ? `\n${items.join('\n')}\n  ` : ''}],\n  themes: [${themes.length > 0 ? `\n${themes.join('\n')}\n  ` : ''}],\n${d.asksApp ? KERNEL : ''}});\n\n` +
          `/** The plugin states table and every plugin's migrations: spread them into database/migrations/index.ts \`allMigrations\`. */\nexport const pluginMigrations = plugins.migrations;\n\n` +
          `/** The host's \`currency\` part (host/package.json), or null: the cron asks it before app.json's \`currency\`. */\n` +
          `export const hostCurrencies: HostCurrency['currencies'] | null = ${d.host['currency'] !== undefined ? 'currencies' : 'null'};\n`,
      };
      const ordered2: DiscoveredPlugins = { ...d, plugins: ordered };
      return [appFile, layerFile(WEB_COMPOSITION, 'webPlugins', 'web', ordered2), layerFile(SHARED_COMPOSITION, 'sharedPlugins', 'shared', ordered2)].filter((f): f is GeneratedFile => f !== null);
    },
  };
}
