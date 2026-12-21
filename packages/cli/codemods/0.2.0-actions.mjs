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
 */
export const description = 'actions: @solobrand/actions, the daily purge of its tables, and the baseline of write routes that are not actions yet';

const BASELINE = '.solobrand/actions-baseline.json';
const PRUNE_IMPORT = "import { pruneActions } from '@solobrand/actions';\n";
const PRUNE_AUTH = '      jobs.push(pruneAuth(app));\n';
const PRUNE_ACTIONS = '      jobs.push(pruneActions(app));\n';
const TEAM_MANAGE = "gate.define('team.manage', (user) => user.via === 'session' && managers.has(user.email.toLowerCase()));";
const TEAM_MANAGE_VERIFIED = "gate.define('team.manage', (user) => user.via === 'session' && user.emailVerifiedAt !== null && managers.has(user.email.toLowerCase()));";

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
  const { actionsBaselineFor, parseManifest, parseSpec } = await import('@solobrand/generator');
  const specText = await readOrNull(api, 'app.json');
  const parsed = specText === null ? null : parseSpec(specText);
  if (parsed === null || !parsed.ok) {
    api.log('app.json: missing or invalid; the baseline is written by the next `sb upgrade` once app.json is valid');
    return;
  }
  const manifest = parseManifest(await readOrNull(api, '.solobrand/manifest.json')) ?? { version: 1, framework: '0', spec: '', files: {} };
  const files = await api.files((p) => /^app\/.+\.tsx?$/.test(p));
  const fs = {
    read: (path) => readOrNull(api, path),
    write: async () => undefined,
    list: async (dir) => files.filter((p) => p.startsWith(`${dir}/`)),
  };
  const { routes, dynamic } = await actionsBaselineFor(fs, '', parsed.value, manifest);
  await api.write(BASELINE, `${JSON.stringify({ version: 1, routes }, null, 2)}\n`);
  api.log(`${BASELINE}: ${routes.length} write route(s) that are not actions yet`);
  for (const f of dynamic) api.log(`${f.path}:${f.line ?? '?'}: ${f.message} (not baselined: fix it by hand)`);
}
