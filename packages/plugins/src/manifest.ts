/**
 * `plugin.json` (plugin@1) and `theme.json` (theme@1): what a plugin or a theme declares.
 * Parsing never throws: it returns the manifest or the issues, each with a translation key
 * (messages.ts) and the JSON path it is about.
 */
import { z } from 'zod';
import { isHostPart } from './host.js';
import { isRange, isVersion } from './semver.js';

export const PLUGIN_SCHEMA_URL = 'https://solobrand.ai/schemas/plugin@1.json';
export const THEME_SCHEMA_URL = 'https://solobrand.ai/schemas/theme@1.json';

/** `<publisher>.<app>.<module>`: three or more lowercase segments, words joined by `-`. */
export const PLUGIN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){2,}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SETTING_KEY = /^[a-z][a-z0-9_]*$/;
const DOTTED = /^[a-z0-9_]+(?:\.[a-z0-9_-]+)+$/;

export interface Localized {
  readonly es: string;
  readonly en: string;
}

export interface PluginManifest {
  readonly id: string;
  readonly version: string;
  readonly name: Localized;
  readonly description: Localized;
  readonly publisher: string;
  /** App name → semver range of the app base it was built for; `*` serves any app (an agnostic plugin). */
  readonly targets: Readonly<Record<string, string>>;
  /** Range of `@solobrand/*`. */
  readonly framework: string;
  /** Other plugin id → range. */
  readonly requires: Readonly<Record<string, string>>;
  /** Permission keys, each `<module>.<action>`. */
  readonly permissions: readonly string[];
  /** Setting key → validation rules; the token `secret` marks a secret (stored encrypted, never shown). */
  readonly settings: Readonly<Record<string, string>>;
  /** SoloBrand services it may call (`ai.search`…). */
  readonly services: readonly string[];
  readonly events: { readonly emits: readonly string[]; readonly listens: readonly string[] };
  /**
   * Contracts it implements (contracts.ts): name → the contract's version it implements
   * (`payments.gateway` → `1.0.0`). Another plugin, or the app, reaches it only through them.
   */
  readonly provides: Readonly<Record<string, string>>;
  /**
   * Contracts it uses: name → the range it accepts and whether it works without one. A required
   * contract that no installed plugin (nor the app) provides fails the composition.
   */
  readonly consumes: Readonly<Record<string, ConsumedContract>>;
  /**
   * Parts of the host contract it imports (host.ts): part → the range it accepts and whether it
   * works without it. The app must provide every required one (its `host/package.json`).
   */
  readonly host?: Readonly<Record<string, ConsumedContract>>;
}

export interface ConsumedContract {
  readonly range: string;
  /** It works (with less) when nothing provides it: a store without a payment gateway yet. */
  readonly optional: boolean;
}

export interface ThemeManifest {
  readonly id: string;
  readonly version: string;
  readonly name: Localized;
  readonly description: Localized;
  readonly publisher: string;
  readonly targets: Readonly<Record<string, string>>;
  readonly framework: string;
  /** Parts of the host contract it imports, as in a plugin. */
  readonly host?: Readonly<Record<string, ConsumedContract>>;
}

export interface ManifestIssue {
  /** JSON path (`requires.solobrand.x.y`, `permissions.2`…); '' = the whole document. */
  readonly path: string;
  readonly key: string;
  readonly params?: Readonly<Record<string, string | number>>;
}

export type ManifestResult<M> = { readonly ok: true; readonly manifest: M } | { readonly ok: false; readonly issues: readonly ManifestIssue[] };

const localized = z.object({ es: z.string().trim().min(1).max(300), en: z.string().trim().min(1).max(300) }).strict();
const range = z.string().refine(isRange, { message: 'range' });

const common = {
  $schema: z.string().optional(),
  id: z.string().max(120).regex(PLUGIN_ID),
  version: z.string().refine(isVersion, { message: 'version' }),
  name: localized,
  description: localized,
  publisher: z.string().max(60).regex(SLUG),
  targets: z.record(z.union([z.literal('*'), z.string().max(60).regex(SLUG)]), range).refine((t) => Object.keys(t).length > 0, { message: 'targets_empty' }),
  framework: range,
};

/** `payments.gateway`: two or more lowercase dotted segments. */
export const CONTRACT_NAME = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*)+$/;
const contractName = z.string().max(80).regex(CONTRACT_NAME);
const consumed = z.union([range.transform((r) => ({ range: r, optional: false })), z.object({ range, optional: z.boolean().default(false) }).strict()]);
const hostField = z.record(z.string().max(40).refine((k): boolean => isHostPart(k), { message: 'host_part' }), consumed).default({});

const pluginSchema = z
  .object({
    ...common,
    provides: z.record(contractName, z.string().refine(isVersion, { message: 'version' })).default({}),
    consumes: z.record(contractName, consumed).default({}),
    host: hostField,
    requires: z.record(z.string().max(120).regex(PLUGIN_ID), range).default({}),
    permissions: z.array(z.string().max(120)).default([]),
    settings: z.record(z.string().max(60).regex(SETTING_KEY), z.string().trim().min(1).max(500)).default({}),
    services: z.array(z.string().max(80).regex(DOTTED)).default([]),
    events: z
      .object({ emits: z.array(z.string().max(120).regex(DOTTED)).default([]), listens: z.array(z.string().max(120).regex(DOTTED)).default([]) })
      .strict()
      .default({ emits: [], listens: [] }),
  })
  .strict();

const themeSchema = z.object({ ...common, host: hostField }).strict();

function zodIssues(error: z.ZodError): ManifestIssue[] {
  return error.issues.map((i) => ({ path: i.path.join('.'), key: 'plugins.manifest.invalid_field', params: { path: i.path.join('.') || '/', detail: i.message } }));
}

/** The module of a plugin: its last id segment (`solobrand.ecommerce.cupones` → `cupones`). */
export function pluginModule(id: string): string {
  return id.slice(id.lastIndexOf('.') + 1);
}

/** The snake form of the module, the prefix of its tables and migration slugs. */
export function pluginTablePrefix(id: string): string {
  return pluginModule(id).replace(/-/g, '_');
}

/** The tokens of a setting's rule string, with `secret` taken out. */
export function settingRule(rule: string): { readonly secret: boolean; readonly rules: string } {
  const tokens = rule.split('|').map((t) => t.trim()).filter((t) => t !== '');
  const secret = tokens.includes('secret');
  return { secret, rules: tokens.filter((t) => t !== 'secret').join('|') };
}

function unique(list: readonly string[], path: string, issues: ManifestIssue[]): void {
  const seen = new Set<string>();
  list.forEach((item, i) => {
    if (seen.has(item)) issues.push({ path: `${path}.${i}`, key: 'plugins.manifest.duplicate', params: { value: item } });
    seen.add(item);
  });
}

export function parsePluginManifest(json: unknown): ManifestResult<PluginManifest> {
  const parsed = pluginSchema.safeParse(json);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const m = parsed.data;
  const issues: ManifestIssue[] = [];
  const module = pluginModule(m.id);
  if (m.requires[m.id] !== undefined) issues.push({ path: `requires.${m.id}`, key: 'plugins.manifest.requires_itself', params: { id: m.id } });
  m.permissions.forEach((p, i) => {
    if (!new RegExp(`^${module.replace(/-/g, '\\-')}\\.[a-z0-9_-]+(?:\\.[a-z0-9_-]+)*$`).test(p)) {
      issues.push({ path: `permissions.${i}`, key: 'plugins.manifest.permission_prefix', params: { permission: p, module } });
    }
  });
  unique(m.permissions, 'permissions', issues);
  unique(m.services, 'services', issues);
  unique(m.events.emits, 'events.emits', issues);
  unique(m.events.listens, 'events.listens', issues);
  for (const name of Object.keys(m.consumes)) {
    if (m.provides[name] !== undefined) issues.push({ path: `consumes.${name}`, key: 'plugins.manifest.consumes_own_contract', params: { contract: name } });
  }
  for (const [key, rule] of Object.entries(m.settings)) {
    if (settingRule(rule).rules === '') issues.push({ path: `settings.${key}`, key: 'plugins.manifest.setting_without_rules', params: { setting: key } });
  }
  if (issues.length > 0) return { ok: false, issues };
  const { $schema: _s, ...manifest } = m;
  return { ok: true, manifest };
}

export function parseThemeManifest(json: unknown): ManifestResult<ThemeManifest> {
  const parsed = themeSchema.safeParse(json);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const { $schema: _s, ...manifest } = parsed.data;
  return { ok: true, manifest };
}
