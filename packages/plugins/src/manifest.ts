/**
 * `plugin.json` (plugin@1) and `theme.json` (theme@1): what a plugin or a theme declares.
 * Parsing never throws: it returns the manifest or the issues, each with a translation key
 * (messages.ts) and the JSON path it is about.
 */
import { declarationProblems, ACTION_ID, UNDONE_IRREVERSIBLE, UNDONE_NOTHING, type ActionSpec } from '@solobrand/actions';
import { z } from 'zod';
import { pluginLimitProblems, type PluginLimit } from './limits.js';
import { pluginExemptionProblems } from './exemptions.js';
import { publicCreditProblems } from './public-credits.js';
import { isHostPart } from './host.js';
import { isRange, isVersion, satisfies } from './semver.js';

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
  /**
   * What it does, as declared actions (A4, design docs/propuestas/apps-nacen-con-mcp.md §3.2): id →
   * the same declaration as `app.json` → `actions` (who, risk, undo, credits, surfaces, route…). Each
   * id starts with the plugin's module (`solobrand.ecommerce.orders` → `orders.refund_order`); its
   * permission, services and event are the plugin's own. Its code is the app entry's `actions`, its
   * `route` (if any) is mounted by `pluginsProvider` through the action runner, and while the plugin
   * is off its actions do not exist (`unknown_action`, as its routes are a 404). Absent: none.
   */
  readonly actions?: Readonly<Record<string, ActionSpec>>;
  /**
   * Its rate limits (P24-325, limits.ts): name → one window or several (all hold). Its routes and
   * actions use them as `limit:<name>`; they are its own, whatever the app has. Absent: none.
   */
  readonly limits?: Readonly<Record<string, readonly PluginLimit[]>>;
  /**
   * Its webhooks that are not actions, each with the reason (P24-323, exemptions.ts): only
   * `POST /api/public/<module>/webhook…` that this plugin registers without a session. Absent: none.
   */
  readonly actions_exempt?: Readonly<Record<string, string>>;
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
    // Each declaration is checked by @solobrand/actions and against the plugin (pluginActionProblems).
    actions: z.record(z.string().max(120), z.unknown()).optional(),
    limits: z
      .record(
        z.string().max(40).regex(SLUG),
        z.array(z.object({ max: z.number().int().min(1).max(1_000_000), perSeconds: z.number().int().min(1).max(31 * 86_400) }).strict()).min(1).max(4),
      )
      .optional(),
    // Which routes: pluginExemptionProblems. The reason is printed by `sb verify`: no control characters.
    actions_exempt: z.record(z.string().max(200), z.string().trim().min(10).max(300).regex(/^\P{C}+$/u)).optional(),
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
  if (m.actions !== undefined) issues.push(...pluginActionProblems(m as Omit<typeof m, 'actions'> & { actions: Readonly<Record<string, unknown>> }));
  if (m.limits !== undefined) issues.push(...pluginLimitProblems({ id: m.id, framework: m.framework, limits: m.limits }));
  if (m.actions_exempt !== undefined) issues.push(...pluginExemptionProblems({ id: m.id, framework: m.framework, actions_exempt: m.actions_exempt }));
  if (issues.length > 0) return { ok: false, issues };
  const { $schema: _s, actions, limits, actions_exempt, ...rest } = m;
  const manifest: PluginManifest = {
    ...rest,
    ...(actions === undefined ? {} : { actions: actions as Readonly<Record<string, ActionSpec>> }),
    ...(limits === undefined ? {} : { limits }),
    ...(actions_exempt === undefined ? {} : { actions_exempt }),
  };
  return { ok: true, manifest };
}

/** Paths a plugin route may sit under without a team session (guarded-routes.ts keeps the same list). */
const OPEN_PUBLIC = '/api/public';
const OPEN_BUYER = '/api/buyer';
const under = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`);

/**
 * What is wrong with a plugin's `actions` (A4): each declaration's own problems (@solobrand/actions,
 * keys `actions.spec.*`), and what only the plugin can tell — the id under its module, a permission
 * it declares, services it declares, an event it emits, an undo among its own actions, and a route
 * that the provider can actually serve to the `who` it declares.
 */
export function pluginActionProblems(m: Pick<PluginManifest, 'id' | 'permissions' | 'services' | 'events'> & { readonly framework?: string; readonly limits?: PluginManifest['limits']; readonly actions: Readonly<Record<string, unknown>> }): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  // Actions exist since 0.2: a plugin that declares them cannot also promise to run on 0.1.
  if (m.framework !== undefined && Object.keys(m.actions).length > 0 && satisfies('0.1.71', m.framework)) issues.push({ path: 'framework', key: 'plugins.manifest.actions_framework', params: { id: m.id, range: m.framework } });
  const module = pluginTablePrefix(m.id);
  const routes = new Map<string, string>();
  for (const [action, raw] of Object.entries(m.actions)) {
    const at = (k: string): string => `actions.${action}${k === '' ? '' : `.${k}`}`;
    const own = declarationProblems(action, raw);
    // The declaration's own problems first: the plugin checks below read fields they validate.
    if (own.length > 0) {
      for (const p of own) issues.push({ path: `actions.${p.path}`, key: p.key, params: { action, ...p.params } });
      continue;
    }
    const spec = raw as ActionSpec;
    if (!action.startsWith(`${module}.`)) issues.push({ path: at(''), key: 'plugins.manifest.action_module', params: { action, module } });
    const permission = spec.who.permission;
    if (permission !== undefined && !m.permissions.includes(permission)) issues.push({ path: at('who.permission'), key: 'plugins.manifest.action_permission', params: { action, permission } });
    for (const service of spec.services ?? []) {
      if (!m.services.includes(service)) issues.push({ path: at('services'), key: 'plugins.manifest.action_service', params: { action, service } });
    }
    if (spec.events !== undefined && !m.events.emits.includes(spec.events)) issues.push({ path: at('events'), key: 'plugins.manifest.action_event', params: { action, event: spec.events } });
    // A guest spends credits only through the declared exception (the runner refuses any other).
    if (spec.public_credits !== undefined) issues.push(...publicCreditProblems(m, action, spec));
    else if (spec.who.public === true && (spec.credits ?? 'none') !== 'none') issues.push({ path: at('credits'), key: 'plugins.manifest.action_public_credits', params: { action } });
    const undone = spec.undone_by;
    if (undone !== UNDONE_NOTHING && undone !== UNDONE_IRREVERSIBLE && ACTION_ID.test(undone) && m.actions[undone] === undefined) {
      issues.push({ path: at('undone_by'), key: 'plugins.manifest.action_undone', params: { action, undone } });
    }
    if (spec.route === undefined) continue;
    const [method = '', path = ''] = spec.route.split(' ');
    const kind = spec.kind ?? (method === 'GET' ? 'read' : 'change');
    if (!under(path, '/api')) issues.push({ path: at('route'), key: 'plugins.manifest.action_route_api', params: { action, route: spec.route } });
    // A change behind a GET could be triggered by a link or an <img>: writes are never GETs.
    if (method === 'GET' && kind === 'change') issues.push({ path: at('route'), key: 'plugins.manifest.action_route_get', params: { action, route: spec.route } });
    // The route is the screen's: who can reach it is the path's (guarded-routes.ts), and it must be who the action names.
    const isPublic = spec.who.public === true;
    if (isPublic !== under(path, OPEN_PUBLIC)) issues.push({ path: at('route'), key: 'plugins.manifest.action_route_public', params: { action, route: spec.route } });
    const isBuyer = spec.who.buyer === true && !isPublic;
    if (isBuyer !== under(path, OPEN_BUYER)) issues.push({ path: at('route'), key: 'plugins.manifest.action_route_buyer', params: { action, route: spec.route } });
    // The record is `:id`; any other param of the path is an input field the action declares (screenAction
    // passes it as input, over the body's), so the runner validates it like the rest of the input.
    const params = path.split('/').filter((seg) => seg.startsWith(':') && seg !== ':id');
    const loose = params.filter((seg) => !/^:[a-z][a-zA-Z0-9_]*$/.test(seg) || spec.input?.[seg.slice(1)] === undefined);
    if (loose.length > 0) issues.push({ path: at('route'), key: 'plugins.manifest.action_route_params', params: { action, route: spec.route, param: loose.join(', ') } });
    // The record is the route's `:id`: a record action without it could never find its row.
    if (spec.record !== undefined && !path.split('/').includes(':id')) issues.push({ path: at('route'), key: 'plugins.manifest.action_route_record', params: { action, route: spec.route } });
    const seen = routes.get(`${method} ${path}`);
    if (seen !== undefined) issues.push({ path: at('route'), key: 'plugins.manifest.action_route_duplicate', params: { action, other: seen, route: spec.route } });
    else routes.set(`${method} ${path}`, action);
  }
  return issues;
}

export function parseThemeManifest(json: unknown): ManifestResult<ThemeManifest> {
  const parsed = themeSchema.safeParse(json);
  if (!parsed.success) return { ok: false, issues: zodIssues(parsed.error) };
  const { $schema: _s, ...manifest } = parsed.data;
  return { ok: true, manifest };
}
