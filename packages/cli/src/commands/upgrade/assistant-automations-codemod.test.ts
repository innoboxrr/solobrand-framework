/** The 0.2.6 codemod of @solobrand/cli: an existing app gets the assistant, door B's OAuth and the automations. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.6', module: './codemods/0.2.6-assistant-automations.mjs', dir: CLI };
const DOORS = 'app/routes/solobrand.ts';
const BOOT = 'bootstrap/app.ts';
const APP = 'web/src/App.tsx';
const LAYOUT = 'web/src/layouts/AppLayout.tsx';
const NEW = ['web/src/layouts/AutomationsLink.tsx', 'web/src/pages/AutomationsPage.tsx'];
// What sb new writes now, without what later codemods add (0.2.9: app.json `storage`).
const template = (path: string): string => {
  const text = readFileSync(join(CLI, '../../templates/app', path), 'utf8').replace(/\r\n/g, '\n');
  return path === 'app.json' ? text.replace('  "storage": {\n    "public": []\n  },\n', '') : text;
};

/** What `sb new` 0.2.5 wrote. */
const OLD: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['app.json', DOORS, BOOT, APP, LAYOUT].map((p) => [p, readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__/app-0.2.5', `${p.replaceAll('/', '_')}.txt`), 'utf8').replace(/\r\n/g, '\n')])),
  'app/actions.generated.ts': 'export const actions = [];\n',
  'src/worker.ts': 'runPluginTasks(app, plugins, controller);\n',
};
const with_ = (path: string, from: string | RegExp, to: string): Record<string, string> => {
  const text = OLD[path] ?? '';
  const next = text.replace(from, to);
  expect(next, `${path}: ${String(from)}`).not.toBe(text);
  return { ...OLD, [path]: next };
};

async function upgrade(files: Readonly<Record<string, string>>) {
  const cwd = tempDir('sb-phase2-');
  writeFiles(cwd, { ...files });
  const logs: string[] = [];
  const run = (): ReturnType<typeof runCodemods> => runCodemods({ cwd, steps: [STEP], from: () => '0.2.5', to: '0.2.6', log: (m) => logs.push(m) });
  const { changed } = await run();
  const read = (p: string): string => (existsSync(join(cwd, p)) ? readFileSync(join(cwd, p), 'utf8') : '');
  const after = Object.fromEntries([...Object.keys(files), ...NEW].filter((p) => existsSync(join(cwd, p))).map((p) => [p, read(p)]));
  return { changed, logs: logs.join('\n'), read, after };
}
/** The code without its comments: the file's own header says what the app was born with. */
const code = (text: string): string => text.replace(/\/\*\*[\s\S]*?\*\/\n/g, '');

describe('codemod 0.2.6: the assistant, OAuth and the automations', () => {
  it('an app sb new 0.2.5 wrote becomes what sb new writes now; again changes nothing', async () => {
    const r = await upgrade(OLD);
    expect(r.logs).not.toContain('by hand');
    for (const path of ['app.json', BOOT, APP, LAYOUT, ...NEW]) expect(r.read(path), path).toBe(template(path));
    expect(code(r.read(DOORS))).toBe(code(template(DOORS)));
    // A second app made of the result: nothing to do (the ledger is not what stops it).
    const again = await upgrade(r.after);
    expect(again.changed).toEqual([]);
    expect(again.logs).not.toContain('by hand');
  });

  it('a store with its own team, menu and providers keeps them: the same team, the same managers, OAuth where it lacked', async () => {
    let doors = (OLD[DOORS] ?? '')
      .replace(/const doorB = appMcp\([^\n]*\n/, "const doorB = appMcp({\n  actions: catalog,\n  name: 'shop',\n  // Door B's team (never «has a users row»).\n  member: async (ctx, user) => (await membershipOf(ctx, user.id))?.active === true,\n});\n")
      .replace(/ {2}\/\/ Door B's OAuth[\s\S]*?(?=\n\})/, '')
      .replace(/\(ctx\) => doorB\.handle\(ctx\)\)/g, "(ctx) => doorB.handle(ctx)).name('mcp')");
    doors = doors.replace(/\n\n\}/, '\n}');
    expect(doors).not.toMatch(/oauth\s*:|\.oauth\b/);
    const spec = JSON.parse(OLD['app.json'] ?? '') as { public: { routes: string[] }; actions_exempt: Record<string, string> };
    const own = spec.public.routes.filter((x) => !x.includes('oauth'));
    const exempt = Object.fromEntries(Object.entries(spec.actions_exempt).filter(([k]) => !k.includes('oauth')).map(([k, v], i) => [k, i === 0 ? 'La "llave" es suya {sí}.' : v]));
    // Its list on one line, as an app may write it.
    const appJson = JSON.stringify({ ...spec, public: { routes: 'ROUTES' }, actions_exempt: exempt }, null, 2).replace('"ROUTES"', `[${own.map((x) => JSON.stringify(x)).join(', ')}]`);
    const r = await upgrade({
      ...OLD,
      'app.json': appJson,
      [DOORS]: doors,
      [BOOT]: (OLD[BOOT] ?? '').replaceAll('isManager', 'isAdministration').replace('linkedServices: platformLinkedServices }', 'linkedServices: platformLinkedServices, actions: { buyer: currentBuyer } }),\n    buyersProvider({})').replace('buyersProvider({}))', 'buyersProvider({})'),
      [LAYOUT]: (OLD[LAYOUT] ?? '').replace('        </nav>', '          <a href="/">Mine</a>\n        </nav>'),
    });
    expect(r.logs).not.toContain('by hand');
    expect(r.read(DOORS)).toContain('appMcp({\n  oauth: true,\n  actions: catalog,');
    expect(r.read(DOORS)).toContain('const assistant = appAssistant(doorB.wiring);');
    expect(r.read(DOORS)).toContain("router.post('/auth/oauth/token', (ctx) => doorB.oauth.handle(ctx));");
    expect(r.read(DOORS)).toContain('operations: { ...mcpSettingsOperations(), ...assistantSettingsOperations() }');
    expect(r.read(BOOT)).toContain('plugins: plugins.plugins, authorize: isAdministration }),');
    expect(r.read(LAYOUT)).toContain('<a href="/">Mine</a>\n          <AutomationsLink className={link} />\n        </nav>');
    expect(r.logs).toContain('audience="buyer"');
    const next = JSON.parse(r.read('app.json')) as typeof spec;
    expect([...next.public.routes].sort()).toEqual([...spec.public.routes, 'GET /api/assistant', 'POST /api/assistant'].sort());
    expect(Object.keys(next.actions_exempt)).toHaveLength(Object.keys(spec.actions_exempt).length + 1);
    // Its own lines keep their bytes.
    expect(r.read('app.json')).toContain(own.map((x) => JSON.stringify(x)).join(', '));
  });

  it('what does not fit is left alone and told, part by part; the rest still goes', async () => {
    const doorA = await upgrade(with_(DOORS, 'operations: mcpSettingsOperations()', 'operations: ownOperations'));
    expect(doorA.read(DOORS)).toBe(with_(DOORS, 'operations: mcpSettingsOperations()', 'operations: ownOperations')[DOORS]);
    expect(doorA.read('app.json')).toBe(OLD['app.json']);
    expect(doorA.logs).toContain('add the assistant by hand');
    // No assistant, no button; the automations do not depend on it.
    expect(doorA.read(LAYOUT)).not.toContain('<Assistant');
    expect(doorA.read(BOOT)).toContain('automationsProvider');

    const noAuthorize = with_(BOOT, 'authorize: isManager, ', '');
    const boot = await upgrade(noAuthorize);
    expect([boot.read(BOOT), boot.read(APP), boot.read(NEW[0] ?? '')]).toEqual([noAuthorize[BOOT], OLD[APP], '']);
    expect(boot.logs).toContain('add automationsProvider by hand');
    expect(boot.read(DOORS)).toContain('appAssistant(');

    const menu = await upgrade(with_(LAYOUT, 'const link = (', 'const item = ('));
    expect(menu.logs).toContain('link /app/automations from your menu by hand');
    expect(menu.read(LAYOUT)).toContain('<Assistant client={client} />');
    expect(menu.read(LAYOUT)).not.toContain('AutomationsLink');

    const early = await upgrade(with_(LAYOUT, '  return (\n    <div', '  if (user === null) return null;\n  return (\n    <span />\n  );\n  return (\n    <div'));
    expect(early.logs).toContain("in your panel's layout by hand");

    const page = await upgrade(with_(APP, '<Route index element={<Dashboard />} />', '<Route index element={home} />'));
    expect(page.logs).toContain('add the page of <Automations /> by hand');
  });

  it('an app with an /api/automations of its own, without doors, or without a valid app.json is not broken', async () => {
    const own = await upgrade({ ...OLD, 'app/routes/automation.ts': "router.group({ prefix: '/api' }, (r) => r.get('/automations', x));\n" });
    expect(own.read(BOOT)).toBe(OLD[BOOT]);
    expect(own.logs).toContain('another `prefix`');

    const { [DOORS]: _doors, ...rest } = OLD;
    const none = await upgrade(rest);
    expect(none.read(LAYOUT)).not.toContain('<Assistant');
    expect(none.read(BOOT)).toContain('automationsProvider');
    expect(none.read('app.json')).toBe(OLD['app.json']);

    const broken = await upgrade({ ...OLD, 'app.json': '{ nope' });
    expect([broken.read(DOORS), broken.read('app.json')]).toEqual([OLD[DOORS], '{ nope']);
    expect(broken.logs).toContain('by hand');

    const cron = await upgrade({ ...OLD, 'src/worker.ts': 'export default {};\n' });
    expect(cron.logs).toContain('scheduled automations need it');
  });
});
