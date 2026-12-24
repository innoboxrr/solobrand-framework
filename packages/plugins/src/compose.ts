/**
 * The composition: what the generator writes into `app/plugins.generated.ts` from every
 * `plugins/<id>/plugin.json` and `themes/<id>/theme.json`. `definePlugins` checks it again
 * at boot (manifests, fit with the app, dependencies, migration names), so a hand-edited or
 * stale composition fails the boot instead of half-working.
 */
import { defineAction, type ActionHandler, type RegisteredAction } from '@solobrand/actions';
import { AppError, type Application, type Listener } from '@solobrand/core';
import type { Migration } from '@solobrand/db';
import type { HttpContext, Kernel, Router } from '@solobrand/http';
import { parsePluginManifest, parseThemeManifest, pluginModule, pluginTablePrefix, type ManifestIssue, type PluginManifest, type ThemeManifest } from './manifest.js';
import type { Provision } from './contracts.js';
import { checkScheduled, type PluginTask } from './scheduled.js';
import { createPluginStatesTable } from './registry.js';
import { resolvePlugins, type ResolveContext } from './resolve.js';

/** What a plugin's `app/index.ts` exports by default. */
export interface AppPluginEntry {
  /**
   * Its routes. They are mounted behind `plugin:<id>`: inactive ⇒ 404, without the plugin doing anything.
   * Born signed-in (P24-249): every route outside `/api/public/…` and `/api/buyer/…` that its group
   * does not already sign in (`auth`, `auth:<guard>`, `buyer`) gets `auth`.
   */
  readonly routes?: (router: Router) => void;
  /**
   * Routes that must answer without a session OUTSIDE `/api/public/…` (a provider's webhook, a file at
   * the site's root): mounted as written, behind `plugin:<id>` too. The exception, spelled out.
   */
  readonly publicRoutes?: (router: Router) => void;
  /** Event → listener. A listener only runs while the plugin is active. */
  readonly listeners?: Readonly<Record<string, Listener<never>>>;
  /** Bindings, always registered. They must not do work by themselves (an inactive plugin still registers). */
  readonly register?: (app: Application) => void;
  /** The contracts it implements (`provide(contract, impl)`), exactly those its `plugin.json` `provides`. */
  readonly provides?: readonly Provision[];
  /**
   * Its scheduled tasks (P24-127): run by the app's cron (`runPluginTasks`) when due, and only
   * while the plugin is active.
   */
  readonly scheduled?: readonly PluginTask[];
  /**
   * The code of its actions (A4): id → handler (`handle`, and `load` for a record action), exactly
   * the ids its `plugin.json` declares. The declaration is the manifest's, never repeated here; the
   * composition joins the two (`PluginSet.actions`) and a route the action declares is mounted by
   * `pluginsProvider`, running through the action runner like every other surface.
   */
  readonly actions?: Readonly<Record<string, PluginActionHandler>>;
}

/** The code of one plugin action; `call.context` is the request's `HttpContext`. */
export type PluginActionHandler = ActionHandler<HttpContext, unknown>;

/** Typing helper for one action's code, keeping its record's type inside: `orders: pluginAction<Order>({ load, handle })`. */
export function pluginAction<R>(handler: ActionHandler<HttpContext, R>): PluginActionHandler {
  return handler as PluginActionHandler;
}

/** Identity helper for a plugin's `app/index.ts`: `export default defineAppPlugin({ routes })`. */
export function defineAppPlugin(entry: AppPluginEntry): AppPluginEntry {
  return entry;
}

/** A plugin's or theme's `lang/es.json` and `lang/en.json`. */
export interface PluginMessages {
  readonly es: Readonly<Record<string, string>>;
  readonly en: Readonly<Record<string, string>>;
}

export interface PluginInput {
  readonly manifest: unknown;
  readonly app?: AppPluginEntry;
  readonly migrations?: readonly Migration[];
  readonly messages?: PluginMessages;
}

export interface ThemeInput {
  readonly manifest: unknown;
  readonly messages?: PluginMessages;
}

/**
 * A plugin's (or theme's) messages: both languages, the same keys, none empty, every key under
 * its module (`<module>.…`), so no plugin can overwrite the app's or another plugin's texts.
 */
export function checkPluginMessages(id: string, messages: unknown): ManifestIssue[] {
  const path = `${id}.lang`;
  const module = pluginModule(id);
  const m = messages as Partial<Record<'es' | 'en', unknown>> | null;
  const catalog = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const es = catalog(m?.es);
  const en = catalog(m?.en);
  if (es === null || en === null) return [{ path, key: 'plugins.lang.incomplete', params: { id } }];
  const issues: ManifestIssue[] = [];
  for (const [locale, other, name] of [[es, en, 'en'], [en, es, 'es']] as const) {
    for (const key of Object.keys(locale)) if (!(key in other)) issues.push({ path, key: 'plugins.lang.missing', params: { id, key, locale: name } });
  }
  for (const [locale, c] of [['es', es], ['en', en]] as const) {
    for (const [key, value] of Object.entries(c)) {
      if (!key.startsWith(`${module}.`)) issues.push({ path, key: 'plugins.lang.prefix', params: { id, key, module } });
      else if (typeof value !== 'string' || value.trim() === '') issues.push({ path, key: 'plugins.lang.empty', params: { id, key, locale } });
    }
  }
  return issues.slice(0, 50);
}

export interface CompositionInput {
  readonly context: ResolveContext;
  readonly plugins: readonly PluginInput[];
  readonly themes?: readonly ThemeInput[];
  /**
   * The app's kernel (`app/kernel.ts`), when some plugin's routes name middleware only the app can have
   * (P24-325): the cron builds it before that plugin's tasks, to know whether the app still has it.
   */
  readonly kernel?: (env: Readonly<Record<string, unknown>>) => Promise<Kernel>;
}

export interface PluginSet {
  readonly kernel?: CompositionInput['kernel'];
  readonly context: ResolveContext;
  /** In dependency order. */
  readonly plugins: readonly PluginManifest[];
  readonly themes: readonly ThemeManifest[];
  readonly entries: ReadonlyMap<string, AppPluginEntry>;
  /** `_plugin_states` first, then every plugin's own (the migrator orders by name). */
  readonly migrations: readonly Migration[];
  /** Every plugin's and theme's texts, merged (keys never collide: each lives under its module). */
  readonly messages: PluginMessages;
  /** Every provision of every plugin, in plugin order. */
  readonly provisions: readonly { readonly by: string; readonly provision: Provision }[];
  /**
   * Every plugin's actions (declaration from its plugin.json + code from its app entry), in plugin
   * order, each with its `plugin`. Give them to the app's action runner with `active:
   * pluginActionActive`: an inactive plugin's actions are `unknown_action` there.
   */
  readonly actions: readonly RegisteredAction<HttpContext>[];
}

const MIGRATION_NAME = /^\d{4}_\d{2}_\d{2}_\d{6}_([a-z0-9]+(?:_[a-z0-9]+)*)$/;

function fail(issues: readonly ManifestIssue[]): never {
  const first = issues[0];
  throw new AppError('internal', 'plugins.errors.composition_invalid', {
    params: { count: issues.length, first: first ? `${first.key} ${JSON.stringify(first.params ?? {})}` : '' },
  });
}

export function definePlugins(input: CompositionInput): PluginSet {
  const issues: ManifestIssue[] = [];
  const parsed: { manifest: PluginManifest; input: PluginInput }[] = [];
  for (const p of input.plugins) {
    const r = parsePluginManifest(p.manifest);
    if (r.ok) parsed.push({ manifest: r.manifest, input: p });
    else issues.push(...r.issues);
  }
  const themes: ThemeManifest[] = [];
  const messages = { es: {} as Record<string, string>, en: {} as Record<string, string> };
  const addMessages = (id: string, m: PluginMessages | undefined): void => {
    if (m === undefined) return;
    const found = checkPluginMessages(id, m);
    if (found.length > 0) issues.push(...found);
    else {
      Object.assign(messages.es, m.es);
      Object.assign(messages.en, m.en);
    }
  };
  for (const p of parsed) addMessages(p.manifest.id, p.input.messages);
  for (const t of input.themes ?? []) {
    const r = parseThemeManifest(t.manifest);
    if (r.ok) {
      themes.push(r.manifest);
      addMessages(r.manifest.id, t.messages);
    } else issues.push(...r.issues);
  }
  if (issues.length > 0) fail(issues);

  const resolution = resolvePlugins(
    parsed.map((p) => p.manifest),
    themes,
    input.context,
  );
  if (!resolution.ok) fail(resolution.issues);

  const byId = new Map(parsed.map((p) => [p.manifest.id, p]));
  const migrations: Migration[] = [createPluginStatesTable];
  const names = new Set<string>([createPluginStatesTable.name]);
  for (const id of resolution.order) {
    const p = byId.get(id);
    const prefix = pluginTablePrefix(id);
    for (const m of p?.input.migrations ?? []) {
      const slug = MIGRATION_NAME.exec(m.name)?.[1];
      if (slug === undefined || !slug.startsWith(`${prefix}_`)) issues.push({ path: `${id}.migrations`, key: 'plugins.compose.migration_prefix', params: { id, migration: m.name, prefix } });
      if (names.has(m.name)) issues.push({ path: `${id}.migrations`, key: 'plugins.compose.migration_duplicate', params: { id, migration: m.name } });
      names.add(m.name);
      migrations.push(m);
    }
  }
  if (issues.length > 0) fail(issues);

  const entries = new Map<string, AppPluginEntry>();
  const provisions: { by: string; provision: Provision }[] = [];
  for (const id of resolution.order) {
    const p = byId.get(id);
    const app = p?.input.app;
    if (app !== undefined) entries.set(id, app);
    issues.push(...checkScheduled(id, app?.scheduled));
    // What the entry hands over must be what the manifest says, version included.
    const declared = p?.manifest.provides ?? {};
    const given = app?.provides ?? [];
    for (const provision of given) {
      const version = declared[provision.contract];
      if (version === undefined) issues.push({ path: `${id}.provides`, key: 'plugins.compose.undeclared_provision', params: { id, contract: provision.contract } });
      else if (version !== provision.version) issues.push({ path: `${id}.provides.${provision.contract}`, key: 'plugins.compose.provision_version', params: { id, contract: provision.contract, declared: version, given: provision.version } });
      else provisions.push({ by: id, provision });
    }
    for (const contract of Object.keys(declared)) {
      if (!given.some((g) => g.contract === contract)) issues.push({ path: `${id}.provides.${contract}`, key: 'plugins.compose.missing_provision', params: { id, contract } });
    }
  }
  if (issues.length > 0) fail(issues);
  const actions = composeActions(resolution.order.map((id) => byId.get(id)).filter((p): p is { manifest: PluginManifest; input: PluginInput } => p !== undefined), issues);
  if (issues.length > 0) fail(issues);
  return {
    ...(input.kernel === undefined ? {} : { kernel: input.kernel }),
    context: input.context,
    plugins: resolution.order.map((id) => byId.get(id)?.manifest).filter((m): m is PluginManifest => m !== undefined),
    themes,
    entries,
    migrations,
    messages,
    provisions,
    actions,
  };
}

/**
 * Each plugin's declared actions joined with their code: the code must be exactly what plugin.json
 * declares (no action without a contract, no contract without code), and no two plugins may
 * declare the same id (two plugins with the same module would).
 */
function composeActions(plugins: readonly { readonly manifest: PluginManifest; readonly input: PluginInput }[], issues: ManifestIssue[]): RegisteredAction<HttpContext>[] {
  const out: RegisteredAction<HttpContext>[] = [];
  const owners = new Map<string, string>();
  for (const { manifest, input } of plugins) {
    const id = manifest.id;
    const declared = manifest.actions ?? {};
    const given = input.app?.actions ?? {};
    for (const action of Object.keys(given)) {
      if (declared[action] === undefined) issues.push({ path: `${id}.actions.${action}`, key: 'plugins.compose.undeclared_action', params: { id, action } });
    }
    for (const [action, spec] of Object.entries(declared)) {
      const handler = Object.prototype.hasOwnProperty.call(given, action) ? given[action] : undefined;
      if (handler === undefined || typeof handler.handle !== 'function') {
        issues.push({ path: `${id}.actions.${action}`, key: 'plugins.compose.missing_action', params: { id, action } });
        continue;
      }
      const other = owners.get(action);
      if (other !== undefined) {
        issues.push({ path: `${id}.actions.${action}`, key: 'plugins.compose.action_duplicate', params: { id, action, other } });
        continue;
      }
      owners.set(action, id);
      if (spec.record !== undefined && typeof handler.load !== 'function') {
        issues.push({ path: `${id}.actions.${action}`, key: 'plugins.compose.action_load', params: { id, action } });
        continue;
      }
      out.push(defineAction<HttpContext, unknown>(action, spec, handler, { plugin: id }));
    }
  }
  return out;
}
