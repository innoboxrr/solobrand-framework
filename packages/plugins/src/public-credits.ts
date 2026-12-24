/**
 * A plugin's public action that spends the owner's credits (`public_credits`, P24-331): what plugin.json
 * must say besides what @solobrand/actions checks, and how a store that already had it on keeps it on.
 */
import { PUBLIC_CREDIT_SWITCHES_DDL, PUBLIC_CREDIT_SWITCHES_TABLE, ACTION_ID, type ActionSpec } from '@solobrand/actions';
import type { Schema } from '@solobrand/db';
import type { ManifestIssue, PluginManifest } from './manifest.js';
import { STATES_TABLE } from './registry.js';
import { satisfies } from './semver.js';

/** The last release that does not know `public_credits` (it refuses the whole manifest). */
const LAST_WITHOUT_PUBLIC_CREDITS = '0.2.18';
/** At least one window of its limit lets one IP through at most this many times in a minute or longer. */
const PER_IP_MAX = 60;

export function publicCreditProblems(m: { readonly id: string; readonly framework?: string; readonly limits?: PluginManifest['limits'] }, action: string, spec: ActionSpec): ManifestIssue[] {
  if (spec.public_credits === undefined) return [];
  const issues: ManifestIssue[] = [];
  if (m.framework !== undefined && satisfies(LAST_WITHOUT_PUBLIC_CREDITS, m.framework)) {
    issues.push({ path: 'framework', key: 'plugins.manifest.public_credits_framework', params: { id: m.id, range: m.framework, version: LAST_WITHOUT_PUBLIC_CREDITS } });
  }
  const tight = (spec.middleware ?? []).some((name) => {
    const limit = name.slice('limit:'.length);
    return name.startsWith('limit:') && Object.hasOwn(m.limits ?? {}, limit) && (m.limits?.[limit] ?? []).some((w) => w.max <= PER_IP_MAX && w.perSeconds >= 60);
  });
  if (!tight) issues.push({ path: `actions.${action}.middleware`, key: 'plugins.manifest.public_credits_limit', params: { action, max: PER_IP_MAX } });
  return issues;
}

/**
 * For the migration of a plugin that already spent credits in public with a route and a cap of its own: a
 * store where the plugin IS ON, and whose old cap `daily` finds, stays on with no more than that cap. Any
 * other store is born off. `daily` is a scalar SQL SELECT, in credits per day; NULL (or none) leaves it off.
 *
 *   up: (schema) => continuePublicCredits(schema, ID, 'ai_search.search_products', 'SELECT … FROM ai_search_days …'),
 *
 * The declared cap and the framework's still apply over it. `sb verify` says when a plugin uses it.
 */
export function continuePublicCredits(schema: Schema, plugin: string, action: string, daily: string): void {
  if (!ACTION_ID.test(action) || !/^[a-z0-9.-]+$/.test(plugin)) throw new Error('@solobrand/plugins: continuePublicCredits needs a plugin id and an action id');
  if (!/^\s*select\s/i.test(daily) || daily.includes(';')) throw new Error('@solobrand/plugins: continuePublicCredits reads the old cap with one SELECT');
  schema.raw(PUBLIC_CREDIT_SWITCHES_DDL);
  schema.raw(
    `INSERT INTO ${PUBLIC_CREDIT_SWITCHES_TABLE} (action, active, daily, updated_at)
      SELECT '${action}', 1, CAST(old.daily AS INTEGER), CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM (SELECT (${daily}) AS daily) AS old
      WHERE CAST(old.daily AS INTEGER) >= 1 AND EXISTS (SELECT 1 FROM ${STATES_TABLE} WHERE plugin_id = '${plugin}' AND active = 1)
      ON CONFLICT (action) DO NOTHING`,
  );
}
