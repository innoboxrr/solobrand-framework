/**
 * The plugins of a running app: which are installed (in the composition), which are active
 * (a row in `_plugin_states`), and their settings. Activating or deactivating is a row, never
 * a rebuild. Every read goes to D1: a Worker has many isolates, and a state cached in one of
 * them would keep a deactivated plugin alive in the others.
 */
import { AppError, type Clock } from '@solobrand/core';
import type { Database, Migration } from '@solobrand/db';
import type { Validator } from '@solobrand/validation';
import { settingRule, type PluginManifest } from './manifest.js';
import type { SecretBox } from './secrets.js';
import { satisfies } from './semver.js';

export const STATES_TABLE = '_plugin_states';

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
  readonly permissions: readonly string[];
  /** Setting key → its validation rule (`secret` marks a secret), so a screen can draw the form. Labels: `<module>.settings.<key>`. */
  readonly settings: Readonly<Record<string, string>>;
  /** The SoloBrand services it consumes (paid by the workspace that hosts the app). */
  readonly services: readonly string[];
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
  /** Refused (`invalid_state`) while a plugin it requires is not active in a fitting version. */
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
  readonly clock: Clock;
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

  const row = (id: string): Promise<Row | null> => db.first<Row>(`SELECT plugin_id, version, active, settings FROM ${STATES_TABLE} WHERE plugin_id = ?`, [id]);
  const rows = (): Promise<Row[]> => db.select<Row>(`SELECT plugin_id, version, active, settings FROM ${STATES_TABLE} ORDER BY plugin_id`);
  const known = (id: string): PluginManifest => {
    const m = byId.get(id);
    if (m === undefined) throw new AppError('not_found', 'plugins.errors.unknown', { params: { id } });
    return m;
  };
  const save = async (m: PluginManifest, active: boolean, settings: Record<string, unknown>): Promise<void> => {
    const now = options.clock.now().toISOString();
    await db.execute(
      `INSERT INTO ${STATES_TABLE} (plugin_id, version, active, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(plugin_id) DO UPDATE SET version = excluded.version, active = excluded.active, settings = excluded.settings, updated_at = excluded.updated_at`,
      [m.id, m.version, active, JSON.stringify(settings), now, now],
    );
  };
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

  const registry: PluginRegistry = {
    manifests: () => order,
    manifest: (id) => byId.get(id) ?? null,

    async isActive(id) {
      if (!byId.has(id)) return false;
      return isOn(await row(id));
    },

    async states() {
      const all = new Map((await rows()).map((r) => [r.plugin_id, r]));
      const out: PluginState[] = order.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        version: m.version,
        installed: true,
        active: isOn(all.get(m.id)),
        requires: m.requires,
        permissions: m.permissions,
        settings: m.settings,
        services: m.services,
      }));
      for (const r of all.values()) {
        if (byId.has(r.plugin_id)) continue;
        out.push({ id: r.plugin_id, name: { es: r.plugin_id, en: r.plugin_id }, description: { es: '', en: '' }, version: r.version, installed: false, active: false, requires: {}, permissions: [], settings: {}, services: [] });
      }
      return out;
    },

    async active() {
      const all = new Map((await rows()).map((r) => [r.plugin_id, r]));
      return order.filter((m) => isOn(all.get(m.id))).map((m) => m.id);
    },

    async activate(id) {
      const m = known(id);
      const all = new Map((await rows()).map((r) => [r.plugin_id, r]));
      const missing = Object.entries(m.requires)
        .filter(([dep, range]) => {
          const d = byId.get(dep);
          return d === undefined || !satisfies(d.version, range) || !isOn(all.get(dep));
        })
        .map(([dep]) => dep);
      if (missing.length > 0) throw new AppError('invalid_state', 'plugins.errors.requires_inactive', { params: { id, missing: missing.join(', ') } });
      const current = all.get(id);
      await save(m, true, current ? parseSettings(current.settings) : {});
    },

    async deactivate(id) {
      const m = known(id);
      const all = new Map((await rows()).map((r) => [r.plugin_id, r]));
      const dependents = order.filter((o) => o.requires[id] !== undefined && isOn(all.get(o.id))).map((o) => o.id);
      if (dependents.length > 0) throw new AppError('invalid_state', 'plugins.errors.required_by', { params: { id, dependents: dependents.join(', ') } });
      const current = all.get(id);
      if (!isOn(current)) return;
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
      const current = await row(id);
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
