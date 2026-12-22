/**
 * Does a set of installed plugins and themes fit together, and fit THIS app?
 * Pure: the generator runs it before writing the composition and `definePlugins` runs it
 * again at boot, so a broken set fails early in both places with the same keys.
 */
import type { ManifestIssue, PluginManifest, ThemeManifest } from './manifest.js';
import { parseVersion, satisfies } from './semver.js';

export interface ResolveContext {
  /** The app's name (`app.json` → `app`). */
  readonly app: string;
  /** The app base's version (its `package.json` version). */
  readonly appVersion: string;
  /** The installed `@solobrand/*` version. */
  readonly framework: string;
  /** Contracts the app itself provides (contract → version): a host's own `team.staff`, say. */
  readonly provides?: Readonly<Record<string, string>>;
  /** Parts of the host contract the app provides (its `host/package.json` → `host`): part → version. */
  readonly host?: Readonly<Record<string, string>>;
}

export interface Resolution {
  readonly ok: boolean;
  /** Plugin ids, every one after the plugins it requires (stable: by id among equals). */
  readonly order: readonly string[];
  readonly issues: readonly ManifestIssue[];
}

/**
 * Framework lines whose plugin contract is an earlier release's, unchanged (additions only): a
 * plugin written for that release runs as is. 0.2 keeps 0.1.71's — plugin.json `actions` is
 * optional and nothing a 0.1 plugin uses changed — so `"framework": "^0.1.13"` still fits an app on
 * 0.2.x instead of breaking every plugin of an app that upgrades. A line that changes the contract
 * is simply not listed here.
 */
export const PLUGIN_CONTRACT_SAME_AS: Readonly<Record<string, string>> = { '0.2': '0.1.71' };

/** Does the installed framework fit a plugin's `framework` range (directly, or through a line that kept the contract)? */
export function frameworkFits(version: string, range: string): boolean {
  if (satisfies(version, range)) return true;
  const v = parseVersion(version);
  if (v === null || v.pre.length > 0) return false;
  const same = PLUGIN_CONTRACT_SAME_AS[`${v.major}.${v.minor}`];
  return same !== undefined && satisfies(same, range);
}

function fits(m: PluginManifest | ThemeManifest, ctx: ResolveContext, issues: ManifestIssue[]): void {
  const range = m.targets[ctx.app] ?? m.targets['*'];
  if (range === undefined) issues.push({ path: `${m.id}.targets`, key: 'plugins.resolve.wrong_app', params: { id: m.id, app: ctx.app, targets: Object.keys(m.targets).join(', ') } });
  else if (m.targets[ctx.app] !== undefined && !satisfies(ctx.appVersion, range)) issues.push({ path: `${m.id}.targets.${ctx.app}`, key: 'plugins.resolve.app_version', params: { id: m.id, range, version: ctx.appVersion } });
  if (!frameworkFits(ctx.framework, m.framework)) issues.push({ path: `${m.id}.framework`, key: 'plugins.resolve.framework_version', params: { id: m.id, range: m.framework, version: ctx.framework } });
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

  // Contracts: a required one needs a provider (a plugin or the app) in its range.
  const providers = new Map<string, { by: string; version: string }[]>();
  const offer = (contract: string, by: string, version: string): void => {
    providers.set(contract, [...(providers.get(contract) ?? []), { by, version }]);
  };
  for (const [contract, version] of Object.entries(ctx.provides ?? {})) offer(contract, 'app', version);
  for (const p of plugins) for (const [contract, version] of Object.entries(p.provides)) offer(contract, p.id, version);
  for (const p of plugins) {
    for (const [contract, want] of Object.entries(p.consumes)) {
      const offered = providers.get(contract) ?? [];
      if (offered.some((o) => satisfies(o.version, want.range)) || want.optional) continue;
      if (offered.length === 0) issues.push({ path: `${p.id}.consumes.${contract}`, key: 'plugins.resolve.no_provider', params: { id: p.id, contract, range: want.range } });
      else issues.push({ path: `${p.id}.consumes.${contract}`, key: 'plugins.resolve.contract_version', params: { id: p.id, contract, range: want.range, offered: offered.map((o) => `${o.by} ${o.version}`).join(', ') } });
    }
  }

  // The host: every part a plugin needs, the app provides in its range.
  for (const p of plugins) {
    for (const [part, want] of Object.entries(p.host ?? {})) {
      const version = ctx.host?.[part];
      if (version !== undefined && satisfies(version, want.range)) continue;
      if (want.optional) continue;
      if (version === undefined) issues.push({ path: `${p.id}.host.${part}`, key: 'plugins.resolve.host_missing', params: { id: p.id, part, range: want.range } });
      else issues.push({ path: `${p.id}.host.${part}`, key: 'plugins.resolve.host_version', params: { id: p.id, part, range: want.range, version } });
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
