/**
 * `plugin.json` → `actions_exempt` (P24-323): the write routes a plugin takes out of the action lock
 * by itself, so that installing it asks nothing of the app's `app.json`. It opens a hole in a security
 * lock, so it is the smallest class that needs one: a webhook a provider posts to.
 *
 *   "actions_exempt": { "POST /api/public/payments/webhook/:gateway": "<why, and who checks the signature>" }
 *
 *  - only `POST /api/public/<the plugin's own module>/webhook…` (or `webhooks`): never the app's or
 *    another plugin's routes, never a buyer's or the panel's;
 *  - only on a route that plugin itself registers, with no middleware but its own declared limits
 *    (`limit:<name>`, limits.ts): a route that signs someone in is a person's change, so an action, and
 *    any other name is code of the app nobody can vouch for. `sb verify` reads it in the code and
 *    the app's contract test on the real router (`pluginExempts`);
 *  - only behind `plugin:<id>`: off, the route is a 404.
 *
 * That the handler checks the signature cannot be read from here: `sb verify` lists every exemption
 * with its reason, for whoever reviews the app.
 */
import type { RegisteredRoute } from '@solobrand/http';
import type { PluginSet } from './compose.js';
import { PLUGIN_LIMIT_FACTORY } from './limits.js';
import type { ManifestIssue, PluginManifest } from './manifest.js';
import { satisfies } from './semver.js';

/** The last release whose plugin.json does not know `actions_exempt` (it refuses the whole manifest). */
export const LAST_FRAMEWORK_WITHOUT_EXEMPTIONS = '0.2.17';

const REST = /^(?:\/(?:[a-z0-9]+(?:[-_][a-z0-9]+)*|:[a-z][a-zA-Z0-9_]*))*$/;

/** Whether `route` is one the plugin with that module may exempt. */
export function isExemptibleRoute(module: string, route: string): boolean {
  for (const word of ['webhook', 'webhooks']) {
    const base = `POST /api/public/${module}/${word}`;
    if (route === base || (route.startsWith(`${base}/`) && REST.test(route.slice(base.length)))) return true;
  }
  return false;
}

export function pluginExemptionProblems(m: { readonly id: string; readonly framework: string; readonly actions_exempt: Readonly<Record<string, string>> }): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  const module = m.id.slice(m.id.lastIndexOf('.') + 1);
  const routes = Object.keys(m.actions_exempt);
  if (routes.length > 0 && satisfies(LAST_FRAMEWORK_WITHOUT_EXEMPTIONS, m.framework)) {
    issues.push({ path: 'framework', key: 'plugins.manifest.exempt_framework', params: { id: m.id, range: m.framework, version: LAST_FRAMEWORK_WITHOUT_EXEMPTIONS } });
  }
  for (const route of routes) {
    if (!isExemptibleRoute(module, route)) issues.push({ path: `actions_exempt.${route}`, key: 'plugins.manifest.exempt_route', params: { id: m.id, route, module } });
  }
  return issues;
}

export interface PluginExemption {
  readonly plugin: string;
  /** `POST /api/public/payments/webhook/:gateway` */
  readonly route: string;
  readonly reason: string;
}

/** Every exemption the installed plugins declare. */
export function pluginExemptions(set: Pick<PluginSet, 'plugins'>): PluginExemption[] {
  return set.plugins.flatMap((m: PluginManifest) => Object.entries(m.actions_exempt ?? {}).map(([route, reason]) => ({ plugin: m.id, route, reason })));
}

/**
 * Whether a registered route is exempt by the plugin that mounted it: the declaring plugin's own
 * gate comes first and nothing follows it but limits that plugin declares. The same path registered by
 * the app or by another plugin is not behind that gate, and one that signs someone in has more than it.
 */
export function pluginExempts(set: Pick<PluginSet, 'plugins'>, route: Pick<RegisteredRoute, 'method' | 'path' | 'middleware'>): boolean {
  const name = `${route.method} ${route.path}`;
  const [gate, ...rest] = route.middleware;
  return set.plugins.some((m) => {
    if (gate !== `plugin:${m.id}` || !Object.hasOwn(m.actions_exempt ?? {}, name)) return false;
    const own = `${PLUGIN_LIMIT_FACTORY}:${m.id}/`;
    return rest.every((n) => n.startsWith(own) && Object.hasOwn(m.limits ?? {}, n.slice(own.length)));
  });
}
