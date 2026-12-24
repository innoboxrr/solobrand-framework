/**
 * `sb verify --plugins` (P24-141.3): what every plugin and theme of the app must hold to install in
 * any SoloBrand app without copying code. Ported from the store's self-contained verifier
 * (solobrandai/sb-app-9 scripts/plugin-verify.ts @ 958475d), on the framework's own parsers:
 *
 *  manifest   plugin.json / theme.json valid (plugin@1, theme@1), id = folder, fit with THIS app
 *             (targets, framework, requires, consumed contracts, host parts)
 *  lang       es and en with the same keys, none empty, all under the plugin's module
 *  imports    only @solobrand/*, react, react-dom, react-router-dom, zod; its own files; and the
 *             PUBLIC entry of a plugin it requires (app/exports.ts, web/index, shared/index)
 *  host       every `@solobrand/host/<module>` it imports is a module of a part its manifest
 *             declares in `host`; the app's host/package.json is valid and complete
 *  contracts  every provide(x) is in `provides` (at the version its defineContract says), every
 *             implementations(x) of someone else's is in `consumes`, every provides has a defineContract
 *  events     every event it emits is in `events.emits`, every one it listens to in `events.listens`
 *  services   SoloBrand services only through `pluginServices` (never the platform client directly),
 *             and every literal service it calls is in `services` (P24-113)
 *  middleware what its routes and actions name exists here: the framework's, this app's, or its own
 *             `limits` as `limit:<name>` (P24-325); every name written as text
 *  tokens     no fixed colours nor dark: variants in its web half (the theme's tokens only)
 *  texts      every t('key') of its web half exists in es and en (its own or the app's)
 *
 * Node only (it reads files); nothing here is deployed.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import {
  HOST_PACKAGE,
  HOST_PARTS,
  PLUGIN_FREE_SERVICES,
  checkPluginMessages,
  hostPartOfModule,
  middlewareUses,
  missingHostExports,
  missingMiddleware,
  parseHostDeclaration,
  parsePluginManifest,
  parseThemeManifest,
  pluginsMessages,
  resolvePlugins,
  type ManifestIssue,
  type PluginManifest,
  type ThemeManifest,
} from '@solobrand/plugins';
import type { CliLocale } from '../../output/messages.js';

export type PluginRule = 'manifest' | 'lang' | 'imports' | 'host' | 'contracts' | 'events' | 'services' | 'tokens' | 'texts' | 'middleware';

export interface PluginFinding {
  /** The plugin's id (its folder when the manifest is unreadable); `app` for the app's own host. */
  readonly plugin: string;
  readonly rule: PluginRule;
  readonly where: string;
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
}

export const verifyPluginsMessages = {
  es: {
    'verify.plugins.unreadable': 'El manifiesto no es JSON válido.',
    'verify.plugins.import_bare': '«{spec}»: un plugin sólo importa @solobrand/*, react, react-dom, react-router-dom y zod.',
    'verify.plugins.import_outside': '«{spec}» sale del plugin: usa el contrato host (@solobrand/host/…) o la entrada pública de un plugin que requieras.',
    'verify.plugins.import_undeclared': 'Usa {other} sin declararlo en `requires`.',
    'verify.plugins.import_internal': 'Importa {file} de {other}: sólo son públicos app/exports.ts, web/index y shared/index.',
    'verify.plugins.host_unknown': '«{spec}» no es un módulo del contrato host.',
    'verify.plugins.host_undeclared': 'Importa {spec} sin declarar la parte «{part}» en `host` de su manifiesto.',
    'verify.plugins.provide_undeclared': 'Provee {contract} sin declararlo en `provides`.',
    'verify.plugins.provide_version': 'Declara {contract} {declared}; el contrato es {version}.',
    'verify.plugins.consume_undeclared': 'Usa {contract} sin declararlo en `consumes`.',
    'verify.plugins.services_direct': 'Usa el cliente de SoloBrand directo ({found}); un plugin llama servicios con `pluginServices` de @solobrand/plugins/services.',
    'verify.plugins.service_undeclared': 'Llama al servicio {service} sin declararlo en `services`.',
    'verify.plugins.provides_undefined': 'Provee {contract} {version} pero no existe defineContract(\'{contract}\', \'{version}\').',
    'verify.plugins.emit_undeclared': 'Emite «{event}» sin declararlo en `events.emits`.',
    'verify.plugins.listen_undeclared': 'Escucha «{event}» sin declararlo en `events.listens`.',
    'verify.plugins.middleware_dynamic': 'Un middleware que no está escrito como texto: nadie puede saber antes de instalarlo si la app lo tiene. Escribe su nombre.',
    'verify.plugins.token': '«{found}»: usa los tokens del tema o di por qué (token-exempt:).',
    'verify.plugins.text_missing': '«{key}» no tiene texto en {locale}.',
  },
  en: {
    'verify.plugins.unreadable': 'The manifest is not valid JSON.',
    'verify.plugins.import_bare': '«{spec}»: a plugin only imports @solobrand/*, react, react-dom, react-router-dom and zod.',
    'verify.plugins.import_outside': '«{spec}» reaches outside the plugin: use the host contract (@solobrand/host/…) or the public entry of a plugin you require.',
    'verify.plugins.import_undeclared': 'Uses {other} without declaring it in `requires`.',
    'verify.plugins.import_internal': 'Imports {file} of {other}: only app/exports.ts, web/index and shared/index are public.',
    'verify.plugins.host_unknown': '«{spec}» is not a module of the host contract.',
    'verify.plugins.host_undeclared': 'Imports {spec} without declaring the part «{part}» in its manifest `host`.',
    'verify.plugins.provide_undeclared': 'Provides {contract} without declaring it in `provides`.',
    'verify.plugins.provide_version': 'Declares {contract} {declared}; the contract is {version}.',
    'verify.plugins.consume_undeclared': 'Uses {contract} without declaring it in `consumes`.',
    'verify.plugins.services_direct': 'Uses the SoloBrand client directly ({found}); a plugin calls services with `pluginServices` from @solobrand/plugins/services.',
    'verify.plugins.service_undeclared': 'Calls the service {service} without declaring it in `services`.',
    'verify.plugins.provides_undefined': 'Provides {contract} {version} but no defineContract(\'{contract}\', \'{version}\') exists.',
    'verify.plugins.emit_undeclared': 'Emits «{event}» without declaring it in `events.emits`.',
    'verify.plugins.listen_undeclared': 'Listens to «{event}» without declaring it in `events.listens`.',
    'verify.plugins.middleware_dynamic': 'Middleware that is not written as text: nobody can tell before installing it whether the app has it. Write its name.',
    'verify.plugins.token': '«{found}»: use the theme\'s tokens or say why (token-exempt:).',
    'verify.plugins.text_missing': '«{key}» has no {locale} text.',
  },
} as const;

/** The finding as a sentence in `locale` (the plugins package's keys included). */
export function pluginFindingText(f: PluginFinding, locale: CliLocale): string {
  const ours: Readonly<Record<string, string>> = verifyPluginsMessages[locale];
  const theirs: Readonly<Record<string, string>> = pluginsMessages[locale];
  const template = ours[f.key] ?? theirs[f.key] ?? f.key;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in f.params ? String(f.params[name]) : whole));
}

const BARE = /^(@solobrand\/[a-z-]+(\/.*)?|react|react-dom(\/client)?|react\/jsx-runtime|react-router-dom|zod)$/;
const PUBLIC = ['app/exports', 'web/index', 'shared/index'];
const PALETTE = /\b(?:bg|text|border|divide|ring|from|via|to|fill|stroke|outline|placeholder|decoration|shadow)-(?:gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)(?:-[0-9]{2,3})?(?:\/[0-9]+)?\b/;
const HEX = /['"`]#[0-9a-fA-F]{3,8}['"`]/;
const DARK = /\bdark:[a-z]/;
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"\n]+)\1/gm;

interface Found {
  readonly dir: string; // plugins/<id> | themes/<id>
  readonly folder: string;
  readonly kind: 'plugin' | 'theme';
  readonly manifest: PluginManifest | ThemeManifest | null;
}

const posix = (p: string): string => p.split(sep).join('/');
const read = (p: string): string => readFileSync(p, 'utf8');

function readJson(p: string): unknown {
  try {
    return JSON.parse(read(p)) as unknown;
  } catch {
    return undefined;
  }
}

function sources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(tsx?|mts)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/** Every `i18n.<locale>.json` under web/src (the app's own web catalogs). */
function webCatalogs(root: string, locale: 'es' | 'en'): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name === `i18n.${locale}.json`) out.push(p);
    }
  };
  walk(join(root, 'web', 'src'));
  return out;
}

function appInfo(root: string): { app: string; version: string } {
  const spec = readJson(join(root, 'app.json')) as { app?: unknown } | undefined;
  const pkg = readJson(join(root, 'package.json')) as { version?: unknown } | undefined;
  return { app: typeof spec?.app === 'string' ? spec.app : '', version: typeof pkg?.version === 'string' && pkg.version !== '' ? pkg.version : '0.0.0' };
}

/** Runs every rule over every plugin and theme under `root`; `framework` is the installed @solobrand/* version. */
export function verifyAppPlugins(root: string, framework: string): PluginFinding[] {
  const findings: PluginFinding[] = [];
  const add = (plugin: string, rule: PluginRule, where: string, key: string, params: Record<string, string | number> = {}): void => void findings.push({ plugin, rule, where, key, params });
  const fromIssue = (plugin: string, rule: PluginRule, where: string, i: ManifestIssue): void => add(plugin, rule, i.path === '' ? where : `${where}#${i.path}`, i.key, { ...(i.params ?? {}) });

  // the packages
  const found: Found[] = [];
  for (const [dirName, kind, file] of [['plugins', 'plugin', 'plugin.json'], ['themes', 'theme', 'theme.json']] as const) {
    const base = join(root, dirName);
    if (!existsSync(base)) continue;
    for (const folder of readdirSync(base).sort()) {
      const path = join(base, folder, file);
      if (!existsSync(path)) continue;
      const dir = `${dirName}/${folder}`;
      const json = readJson(path);
      if (json === undefined) {
        add(folder, 'manifest', `${dir}/${file}`, 'verify.plugins.unreadable');
        found.push({ dir, folder, kind, manifest: null });
        continue;
      }
      const r = kind === 'plugin' ? parsePluginManifest(json) : parseThemeManifest(json);
      if (!r.ok) {
        for (const i of r.issues) fromIssue(folder, 'manifest', `${dir}/${file}`, i);
        found.push({ dir, folder, kind, manifest: null });
        continue;
      }
      if (r.manifest.id !== folder) add(folder, 'manifest', `${dir}/${file}`, 'plugins.manifest.folder_mismatch', { folder, id: r.manifest.id });
      found.push({ dir, folder, kind, manifest: r.manifest });
    }
  }

  // the app's host
  let host: Record<string, string> = {};
  const hostJson = join(root, 'host', 'package.json');
  if (existsSync(hostJson)) {
    const r = parseHostDeclaration(readJson(hostJson));
    if (!r.ok) for (const i of r.issues) fromIssue('app', 'host', 'host/package.json', { ...i, path: '' });
    else {
      host = { ...r.declaration.parts };
      for (const part of Object.keys(r.declaration.parts) as (keyof typeof HOST_PARTS)[]) {
        for (const module of Object.keys(HOST_PARTS[part].modules)) {
          const file = `host/${(r.declaration.exports[module] ?? '').slice(2)}`;
          if (!existsSync(join(root, file))) {
            add('app', 'host', file, 'plugins.host.missing_file', { module, file });
            continue;
          }
          const missing = missingHostExports(module, read(join(root, file)), r.declaration.parts[part]);
          if (missing.length > 0) add('app', 'host', file, 'plugins.host.missing_names', { module, names: missing.join(', ') });
        }
      }
    }
  }

  // fit with this app: targets, framework, requires, contracts, host parts
  const valid = found.filter((f): f is Found & { manifest: PluginManifest | ThemeManifest } => f.manifest !== null);
  const plugins = valid.filter((f) => f.kind === 'plugin').map((f) => f.manifest as PluginManifest);
  const themes = valid.filter((f) => f.kind === 'theme').map((f) => f.manifest as ThemeManifest);
  const info = appInfo(root);
  const resolution = resolvePlugins(plugins, themes, { app: info.app, appVersion: info.version, framework, host });
  for (const i of resolution.issues) {
    const owner = valid.filter((f) => i.path === f.manifest.id || i.path.startsWith(`${f.manifest.id}.`)).sort((a, b) => b.manifest.id.length - a.manifest.id.length)[0];
    fromIssue(owner?.manifest.id ?? 'app', i.key.startsWith('plugins.resolve.host') ? 'host' : 'manifest', owner === undefined ? '' : `${owner.dir}/${owner.kind}.json`, { ...i, path: '' });
  }

  // every contract defined anywhere: variable → name@version
  const contracts = new Map<string, { name: string; version: string }>();
  for (const f of found) for (const file of sources(join(root, f.dir))) for (const m of read(file).matchAll(/export const (\w+)\s*=\s*defineContract<[^>]*>\(\s*'([a-z0-9._-]+)'\s*,\s*'([0-9.]+)'\s*\)/g)) contracts.set(m[1] ?? '', { name: m[2] ?? '', version: m[3] ?? '' });

  // texts: the app's catalogs and every package's
  const catalogs: Record<'es' | 'en', Record<string, string>> = { es: {}, en: {} };
  for (const l of ['es', 'en'] as const) {
    for (const file of [join(root, 'lang', `${l}.json`), ...webCatalogs(root, l)]) {
      const c = existsSync(file) ? readJson(file) : undefined;
      if (typeof c === 'object' && c !== null) Object.assign(catalogs[l], c);
    }
    for (const f of found) {
      const c = readJson(join(root, f.dir, 'lang', `${l}.json`));
      if (typeof c === 'object' && c !== null) Object.assign(catalogs[l], c);
    }
  }

  // the app's own server code: which middleware it has
  const appCode = ['app', 'bootstrap', 'src'].flatMap((d) => sources(join(root, d))).filter((p) => !/\.generated\.[a-z]+$/.test(p)).map(read);

  for (const f of valid) {
    const m = f.manifest;
    const id = m.id;
    const isPlugin = f.kind === 'plugin';
    const pm = isPlugin ? (m as PluginManifest) : null;

    // lang
    const langDir = join(root, f.dir, 'lang');
    if (existsSync(langDir)) {
      const es = existsSync(join(langDir, 'es.json')) ? readJson(join(langDir, 'es.json')) : null;
      const en = existsSync(join(langDir, 'en.json')) ? readJson(join(langDir, 'en.json')) : null;
      for (const i of checkPluginMessages(id, { es: es ?? null, en: en ?? null })) fromIssue(id, 'lang', `${f.dir}/lang`, { ...i, path: '' });
    }

    // middleware
    if (pm !== null) {
      const code = sources(join(root, f.dir, 'app')).map((p) => ({ path: posix(relative(root, p)), source: read(p) }));
      for (const i of missingMiddleware(pm, code, appCode)) add(id, 'middleware', i.path, i.key, { ...(i.params ?? {}) });
      for (const c of code) for (const u of middlewareUses(c.source)) if (u.name === null) add(id, 'middleware', `${c.path}:${u.line}`, 'verify.plugins.middleware_dynamic');
    }

    const requires = new Set(Object.keys(pm?.requires ?? {}));
    const declaredHost = m.host ?? {};
    const emits = new Set(pm?.events.emits ?? []);
    const listens = new Set(pm?.events.listens ?? []);
    for (const file of sources(join(root, f.dir))) {
      const src = read(file);
      const rel = posix(relative(root, file));
      const lineOf = (index: number | undefined): number => src.slice(0, index ?? 0).split('\n').length;

      // imports (static and dynamic) and the host
      for (const im of src.matchAll(IMPORT)) {
        const spec = im[2] ?? '';
        const where = `${rel}:${lineOf(im.index)}`;
        if (spec === HOST_PACKAGE || spec.startsWith(`${HOST_PACKAGE}/`)) {
          const module = spec.slice(HOST_PACKAGE.length + 1);
          const part = hostPartOfModule(module);
          if (part === null) add(id, 'host', where, 'verify.plugins.host_unknown', { spec });
          else if (declaredHost[part] === undefined) add(id, 'host', where, 'verify.plugins.host_undeclared', { spec, part });
          continue;
        }
        if (!spec.startsWith('.')) {
          if (!BARE.test(spec)) add(id, 'imports', where, 'verify.plugins.import_bare', { spec });
          continue;
        }
        const target = posix(normalize(join(dirname(rel), spec)));
        if (target.startsWith(`${f.dir}/`)) continue;
        const other = /^(plugins|themes)\/([^/]+)\/(.+)$/.exec(target);
        if (other === null || other[2] === f.folder) {
          add(id, 'imports', where, 'verify.plugins.import_outside', { spec });
          continue;
        }
        const otherId = other[2] ?? '';
        const entry = (other[3] ?? '').replace(/\.(js|ts|tsx|mjs)$/, '');
        if (!requires.has(otherId)) add(id, 'imports', where, 'verify.plugins.import_undeclared', { other: otherId });
        else if (!PUBLIC.includes(entry)) add(id, 'imports', where, 'verify.plugins.import_internal', { other: otherId, file: other[3] ?? '' });
      }

      if (pm !== null) {
        // contracts
        for (const p of src.matchAll(/\bprovide\(\s*(\w+)/g)) {
          const c = contracts.get(p[1] ?? '');
          if (c === undefined) continue;
          const declared = pm.provides[c.name];
          if (declared === undefined) add(id, 'contracts', rel, 'verify.plugins.provide_undeclared', { contract: c.name });
          else if (declared !== c.version) add(id, 'contracts', rel, 'verify.plugins.provide_version', { contract: c.name, declared, version: c.version });
        }
        for (const u of src.matchAll(/\bimplementations?\(\s*(\w+)\s*[,)]/g)) {
          const c = contracts.get(u[1] ?? '');
          if (c === undefined || pm.provides[c.name] !== undefined) continue;
          if (pm.consumes[c.name] === undefined) add(id, 'contracts', rel, 'verify.plugins.consume_undeclared', { contract: c.name });
        }
        // services (P24-113): only through pluginServices, only the declared ones
        for (const d of src.matchAll(/\b(platformToken|createPlatformClient)\b/g)) add(id, 'services', `${rel}:${lineOf(d.index)}`, 'verify.plugins.services_direct', { found: d[1] ?? '' });
        if (/\bpluginServices\s*\(/.test(src)) {
          for (const c of src.matchAll(/\.call\s*(?:<[^>]*>)?\(\s*['"]([a-z][a-z0-9_.-]*)['"]/g)) {
            const free = pm.services.length > 0 && PLUGIN_FREE_SERVICES.includes(c[1] ?? '');
            if (!free && !pm.services.includes(c[1] ?? '')) add(id, 'services', `${rel}:${lineOf(c.index)}`, 'verify.plugins.service_undeclared', { service: c[1] ?? '' });
          }
        }
        // events
        for (const e of src.matchAll(/\.emit\(\s*'([a-z0-9_.-]+)'/g)) if (!emits.has(e[1] ?? '')) add(id, 'events', rel, 'verify.plugins.emit_undeclared', { event: e[1] ?? '' });
        if (/listeners\s*:/.test(src)) for (const l of src.matchAll(/^\s*'([a-z0-9_-]+\.[a-z0-9_.-]+)':\s*(?:async\s*)?\(/gm)) if (!listens.has(l[1] ?? '')) add(id, 'events', rel, 'verify.plugins.listen_undeclared', { event: l[1] ?? '' });
      }

      // tokens and texts: the web half
      if (!rel.startsWith(`${f.dir}/web/`)) continue;
      const lines = src.split('\n');
      let exempt = false;
      lines.forEach((line, i) => {
        if (line.includes('token-exempt-start')) exempt = true;
        if (line.includes('token-exempt-end')) exempt = false;
        if (exempt || line.includes('token-exempt:') || (lines[i - 1] ?? '').includes('token-exempt:')) return;
        const code = line.replace(/^\s*(\/\/|\*|\/\*).*$/, '');
        for (const re of [PALETTE, HEX, DARK]) {
          const hit = re.exec(code);
          if (hit !== null) add(id, 'tokens', `${rel}:${i + 1}`, 'verify.plugins.token', { found: hit[0] });
        }
      });
      for (const tm of src.matchAll(/\bt\(\s*'([a-z][a-z0-9_.-]+)'/g)) for (const l of ['es', 'en'] as const) if (!((tm[1] ?? '') in catalogs[l])) add(id, 'texts', rel, 'verify.plugins.text_missing', { key: tm[1] ?? '', locale: l });
    }

    // every provides has its defineContract somewhere
    if (pm !== null) for (const [name, v] of Object.entries(pm.provides)) if (![...contracts.values()].some((c) => c.name === name && c.version === v)) add(id, 'contracts', `${f.dir}/plugin.json`, 'verify.plugins.provides_undefined', { contract: name, version: v });
  }
  return findings;
}

/** How many plugins and themes `root` has (for the clean report). */
export function countAppPlugins(root: string): number {
  let n = 0;
  for (const [dir, file] of [['plugins', 'plugin.json'], ['themes', 'theme.json']] as const) {
    const base = join(root, dir);
    if (existsSync(base)) for (const folder of readdirSync(base)) if (existsSync(join(base, folder, file))) n++;
  }
  return n;
}
