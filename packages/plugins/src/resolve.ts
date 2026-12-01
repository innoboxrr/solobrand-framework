/**
 * Does a set of installed plugins and themes fit together, and fit THIS app?
 * Pure: the generator runs it before writing the composition and `definePlugins` runs it
 * again at boot, so a broken set fails early in both places with the same keys.
 */
import type { ManifestIssue, PluginManifest, ThemeManifest } from './manifest.js';
import { satisfies } from './semver.js';

export interface ResolveContext {
  /** The app's name (`app.json` → `app`). */
  readonly app: string;
  /** The app base's version (its `package.json` version). */
  readonly appVersion: string;
  /** The installed `@solobrand/*` version. */
  readonly framework: string;
}

export interface Resolution {
  readonly ok: boolean;
  /** Plugin ids, every one after the plugins it requires (stable: by id among equals). */
  readonly order: readonly string[];
  readonly issues: readonly ManifestIssue[];
}

function fits(m: PluginManifest | ThemeManifest, ctx: ResolveContext, issues: ManifestIssue[]): void {
  const range = m.targets[ctx.app];
  if (range === undefined) issues.push({ path: `${m.id}.targets`, key: 'plugins.resolve.wrong_app', params: { id: m.id, app: ctx.app, targets: Object.keys(m.targets).join(', ') } });
  else if (!satisfies(ctx.appVersion, range)) issues.push({ path: `${m.id}.targets.${ctx.app}`, key: 'plugins.resolve.app_version', params: { id: m.id, range, version: ctx.appVersion } });
  if (!satisfies(ctx.framework, m.framework)) issues.push({ path: `${m.id}.framework`, key: 'plugins.resolve.framework_version', params: { id: m.id, range: m.framework, version: ctx.framework } });
}

export function resolvePlugins(plugins: readonly PluginManifest[], themes: readonly ThemeManifest[], ctx: ResolveContext): Resolution {
  const issues: ManifestIssue[] = [];
  const byId = new Map<string, PluginManifest>();
  const ids = new Set<string>();
  for (const m of [...plugins, ...themes]) {
    if (ids.has(m.id)) issues.push({ path: m.id, key: 'plugins.resolve.duplicate', params: { id: m.id } });
    ids.add(m.id);
    fits(m, ctx, issues);
  }
  for (const p of plugins) byId.set(p.id, p);
  for (const p of plugins) {
    for (const [dep, range] of Object.entries(p.requires)) {
      const d = byId.get(dep);
      if (d === undefined) issues.push({ path: `${p.id}.requires.${dep}`, key: 'plugins.resolve.missing', params: { id: p.id, requires: dep, range } });
      else if (!satisfies(d.version, range)) issues.push({ path: `${p.id}.requires.${dep}`, key: 'plugins.resolve.version', params: { id: p.id, requires: dep, range, version: d.version } });
    }
  }

  // Kahn's algorithm over the known dependencies; what is left over is a cycle.
  const sorted = [...byId.keys()].sort();
  const pending = new Map(sorted.map((id) => [id, Object.keys(byId.get(id)?.requires ?? {}).filter((d) => byId.has(d)).length]));
  const order: string[] = [];
  let ready = sorted.filter((id) => pending.get(id) === 0);
  while (ready.length > 0) {
    const next: string[] = [];
    for (const id of ready) {
      order.push(id);
      pending.delete(id);
      for (const other of sorted) {
        if (!pending.has(other) || byId.get(other)?.requires[id] === undefined) continue;
        const left = (pending.get(other) ?? 1) - 1;
        pending.set(other, left);
        if (left === 0) next.push(other);
      }
    }
    ready = next.sort();
  }
  if (pending.size > 0) issues.push({ path: '', key: 'plugins.resolve.cycle', params: { ids: [...pending.keys()].join(', ') } });

  return { ok: issues.length === 0, order, issues };
}
