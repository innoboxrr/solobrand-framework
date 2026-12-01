/**
 * The composition: what the generator writes into `app/plugins.generated.ts` from every
 * `plugins/<id>/plugin.json` and `themes/<id>/theme.json`. `definePlugins` checks it again
 * at boot (manifests, fit with the app, dependencies, migration names), so a hand-edited or
 * stale composition fails the boot instead of half-working.
 */
import { AppError, type Application, type Listener } from '@solobrand/core';
import type { Migration } from '@solobrand/db';
import type { Router } from '@solobrand/http';
import { parsePluginManifest, parseThemeManifest, pluginTablePrefix, type ManifestIssue, type PluginManifest, type ThemeManifest } from './manifest.js';
import { createPluginStatesTable } from './registry.js';
import { resolvePlugins, type ResolveContext } from './resolve.js';

/** What a plugin's `app/index.ts` exports by default. */
export interface AppPluginEntry {
  /** Its routes. They are mounted behind `plugin:<id>`: inactive ⇒ 404, without the plugin doing anything. */
  readonly routes?: (router: Router) => void;
  /** Event → listener. A listener only runs while the plugin is active. */
  readonly listeners?: Readonly<Record<string, Listener<never>>>;
  /** Bindings, always registered. They must not do work by themselves (an inactive plugin still registers). */
  readonly register?: (app: Application) => void;
}

/** Identity helper for a plugin's `app/index.ts`: `export default defineAppPlugin({ routes })`. */
export function defineAppPlugin(entry: AppPluginEntry): AppPluginEntry {
  return entry;
}

export interface PluginInput {
  readonly manifest: unknown;
  readonly app?: AppPluginEntry;
  readonly migrations?: readonly Migration[];
}

export interface ThemeInput {
  readonly manifest: unknown;
}

export interface CompositionInput {
  readonly context: ResolveContext;
  readonly plugins: readonly PluginInput[];
  readonly themes?: readonly ThemeInput[];
}

export interface PluginSet {
  readonly context: ResolveContext;
  /** In dependency order. */
  readonly plugins: readonly PluginManifest[];
  readonly themes: readonly ThemeManifest[];
  readonly entries: ReadonlyMap<string, AppPluginEntry>;
  /** `_plugin_states` first, then every plugin's own (the migrator orders by name). */
  readonly migrations: readonly Migration[];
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
  for (const t of input.themes ?? []) {
    const r = parseThemeManifest(t.manifest);
    if (r.ok) themes.push(r.manifest);
    else issues.push(...r.issues);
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
  for (const id of resolution.order) {
    const app = byId.get(id)?.input.app;
    if (app !== undefined) entries.set(id, app);
  }
  return {
    context: input.context,
    plugins: resolution.order.map((id) => byId.get(id)?.manifest).filter((m): m is PluginManifest => m !== undefined),
    themes,
    entries,
    migrations,
  };
}
