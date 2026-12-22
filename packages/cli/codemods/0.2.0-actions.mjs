/**
 * 0.2.0 (M12, «las apps nacen con MCP»): an existing app joins the actions without changing what it
 * does.
 *   1. package.json depends on @solobrand/actions (the version its other @solobrand/* have).
 *   2. src/worker.ts prunes the action tables in its daily cron (pruneActions), as `sb new` does.
 *   3. .solobrand/actions-baseline.json lists every route that writes and is not an action yet:
 *      `sb verify --strict` (SoloBrand's push check) then fails only if that list GROWS. It is
 *      written once (an existing baseline is never touched: it only shrinks, by the framework's
 *      tools). A route the check cannot name (a computed path) cannot be baselined: it is logged,
 *      to be written literally or declared as an action by hand.
 *   4. app/providers/AuthServiceProvider.ts: `team.manage` asks for a VERIFIED e-mail (SB·6b): with
 *      open registration, someone could register a manager's e-mail first and manage the app.
 * The app's own MCP (door B) is not switched on: that stays its owner's decision.
 *
 * Registered again under 0.2.1 (same module, idempotent): `sb upgrade` 0.1.x → 0.2.0 failed here
 * (the old sb's cached generator), leaving apps on 0.2.0 without it; 0.2.0 → 0.2.1 runs it then.
 */
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const description = 'actions: @solobrand/actions, the daily purge of its tables, and the baseline of write routes that are not actions yet';

const BASELINE = '.solobrand/actions-baseline.json';
const PRUNE_IMPORT = "import { pruneActions } from '@solobrand/actions';\n";
const PRUNE_AUTH = '      jobs.push(pruneAuth(app));\n';
const PRUNE_ACTIONS = '      jobs.push(pruneActions(app));\n';
const TEAM_MANAGE = "gate.define('team.manage', (user) => user.via === 'session' && managers.has(user.email.toLowerCase()));";
const TEAM_MANAGE_VERIFIED = "gate.define('team.manage', (user) => user.via === 'session' && user.emailVerifiedAt !== null && managers.has(user.email.toLowerCase()));";

/** The actions plugins/<id>/plugin.json declare, id → its `who` (for app.json's undone_by); unreadable ones add none. */
export async function pluginActionIdsOf(api) {
  const out = {};
  for (const path of await api.files((p) => /^plugins\/[^/]+\/plugin\.json$/.test(p))) {
    try {
      const actions = JSON.parse(await api.read(path))?.actions;
      if (actions !== null && typeof actions === 'object' && !Array.isArray(actions)) for (const [id, decl] of Object.entries(actions)) out[id] = decl?.who;
    } catch {
      // unreadable: none from it
    }
  }
  return out;
}

/**
 * The baseline, computed by the generator this upgrade just installed, in a fresh Node process.
 * `sb upgrade` runs its codemods inside the sb that started it (the OLD one), whose
 * `@solobrand/generator` is already loaded and cached: an `import()` here would get the old module
 * (0.1.x has no `actionsBaselineFor`). The child resolves the same package from this file's
 * folder, from disk, and only reads what it is given on stdin (the app's files never leave memory).
 * @param {{ spec: string | null, manifest: string | null, files: Record<string, string>, pluginActions?: Record<string, unknown> }} input
 * @returns {{ ok: false } | { ok: true, routes: string[], dynamic: { path: string, line?: number, message: string }[] }}
 */
export function baselineInFreshProcess(input) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], {
    cwd: dirname(fileURLToPath(import.meta.url)),
    input: JSON.stringify(input),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    // A huge tree or a hang must not leave `sb upgrade` waiting forever (SB·6): it fails, untouched.
    timeout: 60_000,
  });
  if (r.error?.code === 'ETIMEDOUT') throw new Error('the baseline took more than 60 s; nothing was written');
  if (r.status !== 0) throw new Error(`the baseline could not be computed: ${(r.stderr || r.error?.message || '').trim().split('\n').slice(-3).join(' ')}`);
  return JSON.parse(r.stdout);
}

const CHILD = `
const { actionsBaselineFor, parseManifest, parseSpec } = await import('@solobrand/generator');
let text = '';
for await (const chunk of process.stdin) text += chunk;
const input = JSON.parse(text);
// undone_by may name a plugin's action (0.2.8): the ids its plugins declare, read by the caller.
const parsed = input.spec === null ? null : parseSpec(input.spec, { pluginActions: new Map(Object.entries(input.pluginActions ?? {})) });
if (parsed === null || !parsed.ok) {
  process.stdout.write(JSON.stringify({ ok: false }));
} else {
  const manifest = parseManifest(input.manifest) ?? { version: 1, framework: '0', spec: '', files: {} };
  const paths = Object.keys(input.files);
  const fs = {
    read: async (path) => (Object.prototype.hasOwnProperty.call(input.files, path) ? input.files[path] : null),
    write: async () => undefined,
    list: async (dir) => paths.filter((p) => p.startsWith(dir + '/')),
  };
  const { routes, dynamic } = await actionsBaselineFor(fs, '', parsed.value, manifest);
  process.stdout.write(JSON.stringify({ ok: true, routes, dynamic: dynamic.map((f) => ({ path: f.path, line: f.line, message: f.message })) }));
}
`;

/** AuthServiceProvider.ts with team.manage for verified e-mails only, or null (done, or not the shape sb new wrote). */
export function requireVerifiedManagers(source) {
  if (source.split(TEAM_MANAGE).length !== 2) return null;
  return source.replace(TEAM_MANAGE, TEAM_MANAGE_VERIFIED);
}

/** package.json with @solobrand/actions next to the others, or null when nothing to do. */
export function addActionsDependency(text) {
  const pkg = JSON.parse(text);
  const deps = pkg.dependencies ?? {};
  if (deps['@solobrand/actions'] !== undefined) return null;
  const version = deps['@solobrand/core'];
  if (typeof version !== 'string') return null;
  pkg.dependencies = Object.fromEntries(Object.entries({ ...deps, '@solobrand/actions': version }).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** src/worker.ts with the daily purge of the action tables, or null when not the shape `sb new` wrote (or done). */
export function addActionsPrune(source) {
  if (source.includes('pruneActions(')) return null;
  if (source.split(PRUNE_AUTH).length !== 2) return null;
  const firstImport = source.indexOf('import ');
  if (firstImport === -1) return null;
  return (source.slice(0, firstImport) + PRUNE_IMPORT + source.slice(firstImport)).replace(PRUNE_AUTH, PRUNE_AUTH + PRUNE_ACTIONS);
}

async function readOrNull(api, path) {
  try {
    return await api.read(path);
  } catch {
    return null;
  }
}

export default async function (api) {
  const pkgText = await readOrNull(api, 'package.json');
  const pkg = pkgText === null ? null : addActionsDependency(pkgText);
  if (pkg !== null) {
    await api.write('package.json', pkg);
    api.log('package.json: @solobrand/actions added');
  }

  const worker = await readOrNull(api, 'src/worker.ts');
  if (worker !== null) {
    const patched = addActionsPrune(worker.replace(/\r\n/g, '\n'));
    if (patched !== null) {
      await api.write('src/worker.ts', patched);
      api.log('src/worker.ts: the daily cron prunes the action tables');
    } else if (!worker.includes('pruneActions(')) api.log('src/worker.ts: not the shape sb new wrote; add `jobs.push(pruneActions(app))` to the daily cron by hand (docs: actions)');
  }

  const auth = await readOrNull(api, 'app/providers/AuthServiceProvider.ts');
  if (auth !== null) {
    const patched = requireVerifiedManagers(auth.replace(/\r\n/g, '\n'));
    if (patched !== null) {
      await api.write('app/providers/AuthServiceProvider.ts', patched);
      api.log('app/providers/AuthServiceProvider.ts: team.manage only for managers with a verified e-mail');
    } else if (!auth.includes('emailVerifiedAt')) api.log('app/providers/AuthServiceProvider.ts: not the shape sb new wrote; make team.manage require user.emailVerifiedAt !== null by hand (security)');
  }

  if ((await readOrNull(api, BASELINE)) !== null) {
    api.log(`${BASELINE}: already there (it only shrinks), left alone`);
    return;
  }
  const specText = await readOrNull(api, 'app.json');
  const files = {};
  for (const path of await api.files((p) => (/^app\//.test(p) || /^plugins\/[^/]+\/app\//.test(p)) && /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/.test(p))) files[path] = await api.read(path);
  const result = baselineInFreshProcess({ spec: specText, manifest: await readOrNull(api, '.solobrand/manifest.json'), files, pluginActions: await pluginActionIdsOf(api) });
  if (!result.ok) {
    api.log('app.json: missing or invalid; the baseline is written by the next `sb upgrade` once app.json is valid');
    return;
  }
  const { routes, dynamic } = result;
  await api.write(BASELINE, `${JSON.stringify({ version: 1, routes }, null, 2)}\n`);
  api.log(`${BASELINE}: ${routes.length} write route(s) that are not actions yet`);
  for (const f of dynamic) api.log(`${f.path}:${f.line ?? '?'}: ${f.message} (not baselined: fix it by hand)`);
}
