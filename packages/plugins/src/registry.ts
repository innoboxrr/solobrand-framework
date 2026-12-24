/**
 * The plugins of a running app: which are installed (in the composition), which are active
 * (a row in `_plugin_states`), and their settings. Activating or deactivating is a row, never
 * a rebuild. Nothing outlives a request: a Worker has many isolates, and a state cached in one of
 * them would keep a deactivated plugin alive in the others. Within one request (`perRequest`, the
 * registry of its container) the table is read once, whole, so everything in it sees the same state
 * (P24-317); what that request changes, it sees. Outside a request every read goes to D1.
 */
import { AppError, type Clock } from '@solobrand/core';
import type { Database, Migration } from '@solobrand/db';
import type { Validator } from '@solobrand/validation';
import { settingRule, type PluginManifest } from './manifest.js';
import type { SecretBox } from './secrets.js';
import { satisfies } from './semver.js';

export const STATES_TABLE = '_plugin_states';

/**
 * Services a plugin that declares any service may call without declaring them, and that never need
 * a link (SoloBrand does not charge or link them): `operations.get`, to read an async result.
 */
export const PLUGIN_FREE_SERVICES: readonly string[] = ['operations.get'];

export const createPluginStatesTable: Migration = {
  name: '0001_01_01_000100_create_plugin_states_table',
  up(schema) {
    schema.create(STATES_TABLE, (t) => {
      t.id();
      t.string('plugin_id', 120).unique();
      t.string('version', 60);
      t.boolean('active').default(false);
      t.text('settings').default('{}');
      t.timestamps();
    });
  },
  down(schema) {
    schema.dropIfExists(STATES_TABLE);
  },
};

export interface PluginState {
  readonly id: string;
  readonly name: PluginManifest['name'];
  readonly description: PluginManifest['description'];
  /** The installed version (the composition's), or the last one seen when it is no longer installed. */
  readonly version: string;
  /** In the composition. A row whose plugin was removed stays (its data is not deleted) but is never active. */
  readonly installed: boolean;
  readonly active: boolean;
  readonly requires: Readonly<Record<string, string>>;
  /** Contracts it consumes (P24-141.1): a required one needs an active provider to activate it. */
  readonly consumes: PluginManifest['consumes'];
  /** Contracts it provides, at their version. */
  readonly provides: PluginManifest['provides'];
  readonly permissions: readonly string[];
  /** Setting key → its validation rule (`secret` marks a secret), so a screen can draw the form. Labels: `<module>.settings.<key>`. */
  readonly settings: Readonly<Record<string, string>>;
  /** The SoloBrand services it consumes (paid by the workspace that hosts the app). */
  readonly services: readonly string[];
  /**
   * Whether every one of its `services` is linked to the app (`services.linked`, P24-114): true for a
   * plugin with none, null when it could not be told (no `linkedServices` wired, SoloBrand unreachable).
   */
  readonly servicesLinked: boolean | null;
  /** Its services that are not linked (empty when linked or unknown). */
  readonly servicesMissing: readonly string[];
  /** Service → its quota this month as SoloBrand reports it, or null when SoloBrand sends none. */
  readonly serviceQuotas: Readonly<Record<string, ServiceQuota | null>>;
  /**
   * Why an installed plugin does not start in this app, whatever its switch says (P24-325): the
   * middleware its routes name and the app does not have. Absent: it starts.
   */
  readonly missingMiddleware?: readonly string[];
}

/** A linked service's quota this month, as `services.linked` reports it (null limit: no limit). */
export interface ServiceQuota {
  readonly calls_per_month: number | null;
  readonly calls_used: number;
  readonly credits_per_month: number | null;
  readonly credits_used: number;
}

/** What `services.linked` answers: the services linked to the app and, per service, its quota. */
export interface LinkedServices {
  readonly services: readonly string[];
  readonly quotas: Readonly<Record<string, ServiceQuota>>;
}

export interface PluginSettingsView {
  /** Non-secret values as stored. */
  readonly values: Readonly<Record<string, unknown>>;
  /** Secret key → whether a value is stored. A secret is never returned. */
  readonly secrets: Readonly<Record<string, boolean>>;
}

export interface PluginRegistry {
  manifests(): readonly PluginManifest[];
  manifest(id: string): PluginManifest | null;
  isActive(id: string): Promise<boolean>;
  /** Every installed plugin plus every row of one that was removed. */
  states(): Promise<PluginState[]>;
  /** Active ids, in dependency order. */
  active(): Promise<string[]>;
  /**
   * Refused (`invalid_state`) while a plugin it requires is not active in a fitting version, a
   * contract it requires has no active provider, or a SoloBrand service it declares is not linked.
   */
  activate(id: string): Promise<void>;
  /** Refused (`invalid_state`) while an active plugin requires it. */
  deactivate(id: string): Promise<void>;
  settings(id: string): Promise<PluginSettingsView>;
  /** A non-secret setting's stored value. */
  setting(id: string, key: string): Promise<unknown>;
  /** A secret's plaintext, for the server only. */
  secret(id: string, key: string): Promise<string | null>;
  /**
   * Validates `input` against the manifest's rules and stores it. A secret left out (or `''`)
   * keeps the stored one; unknown keys are dropped.
   */
  configure(id: string, input: Readonly<Record<string, unknown>>): Promise<PluginSettingsView>;
}

type Row = {
  readonly plugin_id: string;
  readonly version: string;
  readonly active: number | boolean;
  readonly settings: string;
};

export interface RegistryOptions {
  readonly db: Database;
  /** Built lazily: only settings with secrets need APP_KEY. */
  readonly secrets: () => SecretBox;
  readonly validator: Validator;
  /** This registry lives as long as one request: it reads the states once. Never for one that is kept longer. */
  readonly perRequest?: boolean;
  /** Plugins that cannot run in this app: id → the middleware they lack (P24-325). Read on every call. */
  readonly lacking?: () => ReadonlyMap<string, readonly string[]>;
  readonly clock: Clock;
  /** Contracts the app itself provides (always on): contract → version. They satisfy any consumer. */
  readonly appProvides?: Readonly<Record<string, string>>;
  /**
   * The services linked to the app (P24-114), or null when it cannot be told. `fresh` skips any
   * cache (activation). Absent: no check, and `servicesLinked` is null.
   */
  readonly linked?: (fresh: boolean) => Promise<LinkedServices | null>;
  /**
   * A SoloBrand service's name for people, in each language (`ai.listing_copy` → «Textos con IA»),
   * or null when the app has none. Error texts never show a service id.
   */
  readonly serviceName?: (service: string) => { readonly es: string; readonly en: string } | null;
}

function parseSettings(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createPluginRegistry(order: readonly PluginManifest[], options: RegistryOptions): PluginRegistry {
  const byId = new Map(order.map((m) => [m.id, m]));
  const { db } = options;

  // What D1 says now: every change starts here, never from what the request read before.
  const freshRow = (id: string): Promise<Row | null> => db.first<Row>(`SELECT plugin_id, version, active, settings FROM ${STATES_TABLE} WHERE plugin_id = ?`, [id]);
  const freshRows = (): Promise<Row[]> => db.select<Row>(`SELECT plugin_id, version, active, settings FROM ${STATES_TABLE} ORDER BY plugin_id`);
  let read: Promise<Row[]> | null = null;
  const rows = (): Promise<Row[]> => {
    if (options.perRequest !== true) return freshRows();
    if (read === null) {
      const mine = freshRows();
      read = mine;
      // A failure is not an answer: the next one asks again.
      mine.catch(() => {
        if (read === mine) read = null;
      });
    }
    return read;
  };
  const row = async (id: string): Promise<Row | null> => (options.perRequest === true ? ((await rows()).find((r) => r.plugin_id === id) ?? null) : freshRow(id));
  const known = (id: string): PluginManifest => {
    const m = byId.get(id);
    if (m === undefined) throw new AppError('not_found', 'plugins.errors.unknown', { params: { id } });
    return m;
  };
  const save = async (m: PluginManifest, active: boolean, settings: Record<string, unknown>): Promise<void> => {
    const now = options.clock.now().toISOString();
    // Forgotten before and after: neither what was read, nor a read under way meanwhile, outlives the change.
    read = null;
    try {
      await db.execute(
        `INSERT INTO ${STATES_TABLE} (plugin_id, version, active, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(plugin_id) DO UPDATE SET version = excluded.version, active = excluded.active, settings = excluded.settings, updated_at = excluded.updated_at`,
        [m.id, m.version, active, JSON.stringify(settings), now, now],
      );
    } finally {
      read = null;
    }
  };
  /** Plugins by their manifest name in each language, for error texts (anexo C H-02): «Pedidos, Catálogo». */
  const named = (ids: readonly string[]): { es: string; en: string } => ({
    es: ids.map((i) => byId.get(i)?.name.es ?? i).join(', '),
    en: ids.map((i) => byId.get(i)?.name.en ?? i).join(', '),
  });
  const appProvides = options.appProvides ?? {};
  const isOn = (r: Row | null | undefined): boolean => r !== null && r !== undefined && (r.active === true || r.active === 1);
  const view = (m: PluginManifest, stored: Record<string, unknown>): PluginSettingsView => {
    const values: Record<string, unknown> = {};
    const secrets: Record<string, boolean> = {};
    for (const [key, rule] of Object.entries(m.settings)) {
      if (settingRule(rule).secret) secrets[key] = typeof stored[key] === 'string' && stored[key] !== '';
      else if (key in stored) values[key] = stored[key];
    }
    return { values, secrets };
  };

  /**
   * What stops a plugin here: its own missing middleware, or that of a plugin it needs (`requires`, or
   * the only providers of a contract it cannot do without). Null when nothing does.
   */
  const stopped = (id: string, path: readonly string[] = []): readonly string[] | null => {
    const lacking = options.lacking?.();
    if (lacking === undefined || lacking.size === 0 || path.includes(id)) return null;
    const own = lacking.get(id);
    if (own !== undefined) return own;
    const m = byId.get(id);
    if (m === undefined) return null;
    const via = [...path, id];
    for (const dep of Object.keys(m.requires)) {
      const why = stopped(dep, via);
      if (why !== null) return why;
    }
    for (const [contract, want] of Object.entries(m.consumes)) {
      const fromApp = appProvides[contract];
      if (want.optional || (fromApp !== undefined && satisfies(fromApp, want.range))) continue;
      const whys = order.filter((o) => o.id !== id && o.provides[contract] !== undefined && satisfies(o.provides[contract] ?? '', want.range)).map((o) => stopped(o.id, via));
      const first = whys[0];
      if (first !== undefined && first !== null && whys.every((w) => w !== null)) return first;
    }
    return null;
  };
  const runs = (id: string, r: Row | null | undefined): boolean => isOn(r) && stopped(id) === null;

  const linkedNow = async (fresh: boolean): Promise<LinkedServices | null> => {
    if (options.linked === undefined) return null;
    try {
      return await options.linked(fresh);
    } catch {
      return null;
    }
  };
  const serviceView = (m: PluginManifest, linked: LinkedServices | null): Pick<PluginState, 'servicesLinked' | 'servicesMissing' | 'serviceQuotas'> => {
    const serviceQuotas: Record<string, ServiceQuota | null> = {};
    for (const s of m.services) serviceQuotas[s] = linked?.quotas[s] ?? null;
    if (m.services.length === 0) return { servicesLinked: true, servicesMissing: [], serviceQuotas };
    if (linked === null) return { servicesLinked: null, servicesMissing: [], serviceQuotas };
    const servicesMissing = m.services.filter((s) => !PLUGIN_FREE_SERVICES.includes(s) && !linked.services.includes(s));
    return { servicesLinked: servicesMissing.length === 0, servicesMissing, serviceQuotas };
  };

  const registry: PluginRegistry = {
    manifests: () => order,
    manifest: (id) => byId.get(id) ?? null,

    async isActive(id) {
      if (!byId.has(id)) return false;
      return runs(id, await row(id));
    },

    async states() {
      const all = new Map((await rows()).map((r) => [r.plugin_id, r]));
      const linked = order.some((m) => m.services.length > 0) ? await linkedNow(false) : null;
      const out: PluginState[] = order.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        version: m.version,
        installed: true,
        active: runs(m.id, all.get(m.id)),
        requires: m.requires,
        consumes: m.consumes,
        provides: m.provides,
        permissions: m.permissions,
        settings: m.settings,
        services: m.services,
        ...serviceView(m, linked),
        ...(stopped(m.id) === null ? {} : { missingMiddleware: stopped(m.id) ?? [] }),
      }));
      for (const r of all.values()) {
        if (byId.has(r.plugin_id)) continue;
        out.push({ id: r.plugin_id, name: { es: r.plugin_id, en: r.plugin_id }, description: { es: '', en: '' }, version: r.version, installed: false, active: false, requires: {}, consumes: {}, provides: {}, permissions: [], settings: {}, services: [], servicesLinked: true, servicesMissing: [], serviceQuotas: {} });
      }
      return out;
    },

    async active() {
      const all = new Map((await rows()).map((r) => [r.plugin_id, r]));
      return order.filter((m) => runs(m.id, all.get(m.id))).map((m) => m.id);
    },

    async activate(id) {
      const m = known(id);
      const why = stopped(id);
      if (why !== null) {
        const self = named([id]);
        throw new AppError('invalid_state', 'plugins.errors.missing_middleware', { params: { id, middleware: why.join(', '), name_es: self.es, name_en: self.en } });
      }
      const all = new Map((await freshRows()).map((r) => [r.plugin_id, r]));
      const missing = Object.entries(m.requires)
        .filter(([dep, range]) => {
          const d = byId.get(dep);
          return d === undefined || !satisfies(d.version, range) || !isOn(all.get(dep));
        })
        .map(([dep]) => dep);
      if (missing.length > 0) {
        const n = named(missing);
        const self = named([id]);
        throw new AppError('invalid_state', 'plugins.errors.requires_inactive', { params: { id, missing: missing.join(', '), name_es: self.es, name_en: self.en, missing_es: n.es, missing_en: n.en } });
      }
      // A required contract needs an active provider in range (or the app's own), P24-141.1.
      for (const [contract, want] of Object.entries(m.consumes)) {
        if (want.optional) continue;
        const fromApp = appProvides[contract];
        if (fromApp !== undefined && satisfies(fromApp, want.range)) continue;
        const offered = order.filter((o) => o.id !== id && o.provides[contract] !== undefined && satisfies(o.provides[contract] ?? '', want.range));
        if (offered.some((o) => isOn(all.get(o.id)))) continue;
        const self = named([id]);
        const n = named(offered.map((o) => o.id));
        throw new AppError('invalid_state', 'plugins.errors.contract_inactive', {
          params: { id, contract, providers: offered.map((o) => o.id).join(', '), name_es: self.es, name_en: self.en, providers_es: n.es || '—', providers_en: n.en || '—' },
        });
      }
      // Every SoloBrand service it declares must be linked to the app (P24-114). When SoloBrand
      // cannot be asked, it is let through: SoloBrand still refuses an unlinked call and its spend.
      if (m.services.length > 0) {
        const { servicesMissing } = serviceView(m, await linkedNow(true));
        if (servicesMissing.length > 0) {
          const self = named([id]);
          // Names for people, never ids (the owner's rule): with every name known the text lists
          // them; otherwise it only counts. `services` keeps the ids for a screen to name them.
          const names = servicesMissing.map((svc) => options.serviceName?.(svc) ?? null);
          const allNamed = names.every((n) => n !== null);
          const params = { id, services: servicesMissing.join(','), count: servicesMissing.length, name_es: self.es, name_en: self.en };
          throw allNamed
            ? new AppError('invalid_state', 'plugins.errors.service_unlinked', { params: { ...params, services_es: names.map((n) => n?.es ?? '').join(', '), services_en: names.map((n) => n?.en ?? '').join(', ') } })
            : new AppError('invalid_state', 'plugins.errors.service_unlinked_unnamed', { params });
        }
      }
      const current = all.get(id);
      await save(m, true, current ? parseSettings(current.settings) : {});
    },

    async deactivate(id) {
      const m = known(id);
      const all = new Map((await freshRows()).map((r) => [r.plugin_id, r]));
      const dependents = order.filter((o) => o.requires[id] !== undefined && isOn(all.get(o.id))).map((o) => o.id);
      if (dependents.length > 0) {
        const n = named(dependents);
        const self = named([id]);
        throw new AppError('invalid_state', 'plugins.errors.required_by', { params: { id, dependents: dependents.join(', '), name_es: self.es, name_en: self.en, dependents_es: n.es, dependents_en: n.en } });
      }
      const current = all.get(id);
      if (!isOn(current)) return;
      // The last active provider of a contract an active plugin requires stays on (P24-141.1).
      for (const [contract, version] of Object.entries(m.provides)) {
        const needing = order.filter((o) => {
          const want = o.consumes[contract];
          return o.id !== id && isOn(all.get(o.id)) && want !== undefined && !want.optional && satisfies(version, want.range);
        });
        const left = needing.filter((o) => {
          const range = o.consumes[contract]?.range ?? '';
          const fromApp = appProvides[contract];
          if (fromApp !== undefined && satisfies(fromApp, range)) return false;
          return !order.some((p) => p.id !== id && p.id !== o.id && isOn(all.get(p.id)) && p.provides[contract] !== undefined && satisfies(p.provides[contract] ?? '', range));
        });
        if (left.length > 0) {
          const n = named(left.map((o) => o.id));
          const self = named([id]);
          throw new AppError('invalid_state', 'plugins.errors.provides_required', {
            params: { id, contract, dependents: left.map((o) => o.id).join(', '), name_es: self.es, name_en: self.en, dependents_es: n.es, dependents_en: n.en },
          });
        }
      }
      await save(m, false, current ? parseSettings(current.settings) : {});
    },

    async settings(id) {
      const m = known(id);
      const r = await row(id);
      return view(m, r ? parseSettings(r.settings) : {});
    },

    async setting(id, key) {
      const m = known(id);
      const rule = m.settings[key];
      if (rule === undefined || settingRule(rule).secret) return null;
      const r = await row(id);
      return r ? (parseSettings(r.settings)[key] ?? null) : null;
    },

    async secret(id, key) {
      const m = known(id);
      const rule = m.settings[key];
      if (rule === undefined || !settingRule(rule).secret) return null;
      const r = await row(id);
      const sealed = r ? parseSettings(r.settings)[key] : undefined;
      if (typeof sealed !== 'string' || sealed === '') return null;
      return options.secrets().open(sealed, `${id}:${key}`);
    },

    async configure(id, input) {
      const m = known(id);
      const current = await freshRow(id);
      const stored = current ? parseSettings(current.settings) : {};
      const rules: Record<string, string> = {};
      const kept: string[] = [];
      for (const [key, rule] of Object.entries(m.settings)) {
        const { secret, rules: r } = settingRule(rule);
        const given = input[key];
        if (secret && (given === undefined || given === '') && typeof stored[key] === 'string' && stored[key] !== '') {
          kept.push(key);
          continue;
        }
        rules[key] = r;
      }
      const result = await options.validator.validate(input, rules);
      if (!result.ok) {
        const e = result.error;
        const extra: { params?: Record<string, string | number>; errors?: Record<string, readonly string[]> } = {};
        if (e.params) extra.params = { ...e.params };
        if (e.errors) extra.errors = { ...e.errors };
        throw new AppError('validation_failed', e.messageKey, extra);
      }
      const next: Record<string, unknown> = {};
      for (const key of kept) next[key] = stored[key];
      for (const [key, value] of Object.entries(result.value.data)) {
        const rule = m.settings[key];
        if (rule === undefined) continue;
        if (settingRule(rule).secret) {
          if (value === undefined || value === null || value === '') continue;
          next[key] = await options.secrets().seal(String(value), `${id}:${key}`);
        } else if (value !== undefined) {
          next[key] = value;
        }
      }
      await save(m, isOn(current), next);
      return view(m, next);
    },
  };
  return registry;
}
