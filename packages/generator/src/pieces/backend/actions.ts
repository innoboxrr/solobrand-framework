/**
 * `app/actions.generated.ts` (M5): every CRUD action of app.json as a declared action of
 * @solobrand/actions, run by its own FormRequest (`formRequestAction`). The screen keeps calling
 * the same routes with the same answers; the app's MCP and SoloBrand call the same code through the
 * runner. Nothing for the app to write: the declaration comes from the model (design §3.2).
 *
 *   index   → <module>.list_<plural>    read    safe
 *   show    → <module>.show_<singular>  read    safe
 *   store   → <module>.create_<singular> change safe     undone by delete (or irreversible + confirm)
 *   update  → <module>.update_<singular> change review   undone by itself
 *   destroy → <module>.delete_<singular> change confirm  irreversible
 *
 * `destroy` is `confirm` even with soft deletes until the framework generates a restore action.
 */
import type { ActionSpec } from '@solobrand/actions';
import type { ActionName, AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, key, q, render, type Lines } from './code.js';
import { stringLength, type Field } from './fields.js';
import { allModels, isPublic, ROW_ACTIONS, type ModelInfo } from './info.js';
import { crudActionIdOf } from './action-ids.js';
import { words } from './naming.js';
import { requestClass } from './requests.js';

export const ACTIONS_PATH = 'app/actions.generated.ts';

const METHOD: Readonly<Record<ActionName, string>> = { index: 'GET', show: 'GET', store: 'POST', update: 'PUT', destroy: 'DELETE' };

const LABEL: Readonly<Record<'es' | 'en', Readonly<Record<ActionName, string>>>> = {
  es: { index: 'Listar', show: 'Ver', store: 'Crear', update: 'Editar', destroy: 'Eliminar' },
  en: { index: 'List', show: 'View', store: 'Create', update: 'Edit', destroy: 'Delete' },
};

/** `bookings`, `line_items`: the module of a model's actions (its table, which is snake_case). */
export const actionModule = (m: ModelInfo): string => m.table;

/** The id of one CRUD action of a model: `bookings.create_booking`. */
export function crudActionId(m: ModelInfo, action: ActionName): string {
  return crudActionIdOf(m.table, m.name, action);
}

const humanize = (name: string): string => words(name).join(' ').replace(/^./, (c) => c.toUpperCase());

function label(m: ModelInfo, action: ActionName, locale: 'es' | 'en'): string {
  const labels = m.spec.labels?.[locale];
  const noun = action === 'index' ? (labels?.title ?? humanize(m.table)) : (labels?.singular ?? humanize(m.name));
  return `${LABEL[locale][action]} ${noun}`;
}

/** A model field as an action input field (the schema a client sees; the FormRequest still validates). */
function inputSpec(f: Field, optional: boolean): string {
  const head = f.type === 'enum' ? `enum:${f.values.join(',')}` : f.type;
  const parts = [head];
  if (optional) parts.push('sometimes');
  if (f.nullable) parts.push('nullable');
  if (f.min !== null) parts.push(`min:${f.min}`);
  const max = stringLength(f) ?? f.max;
  if (max !== null) parts.push(`max:${max}`);
  return parts.join('|');
}

function inputOf(m: ModelInfo, action: ActionName): Record<string, string> {
  const out: Record<string, string> = {};
  if (action === 'index') {
    out['page'] = 'integer|sometimes|nullable|min:1';
    out['per_page'] = 'integer|sometimes|nullable|min:1|max:100';
    if (m.searchable.length > 0) out['q'] = 'string|sometimes|nullable|max:100';
    return out;
  }
  if (action !== 'store' && action !== 'update') return out;
  for (const b of m.belongsTo) if (b.foreignKey !== m.owner) out[b.foreignKey] = action === 'update' ? 'id|sometimes' : 'id';
  for (const f of m.fields) {
    if (f.readonly) continue;
    out[f.name] = inputSpec(f, action === 'update' || (f.default !== undefined && !f.nullable));
  }
  return out;
}

function whoOf(m: ModelInfo, action: ActionName): string {
  if (isPublic(m, action)) return '{ public: true }';
  const parts = [m.owner !== null && ROW_ACTIONS.includes(action) ? 'owner: true' : 'user: true'];
  const scope = m.scopes[action];
  if (scope !== undefined) parts.push(`scope: ${q(scope)}`);
  return `{ ${parts.join(', ')} }`;
}

function riskOf(m: ModelInfo, action: ActionName): { risk: string; undone: string } {
  switch (action) {
    case 'index':
    case 'show':
      return { risk: 'safe', undone: 'nothing' };
    case 'store':
      return m.actions.includes('destroy') ? { risk: 'safe', undone: crudActionId(m, 'destroy') } : { risk: 'confirm', undone: 'irreversible' };
    case 'update':
      return { risk: 'review', undone: crudActionId(m, 'update') };
    case 'destroy':
      return { risk: 'confirm', undone: 'irreversible' };
  }
}

function entry(m: ModelInfo, action: ActionName): Lines {
  const { risk, undone } = riskOf(m, action);
  const input = inputOf(m, action);
  const isRow = ROW_ACTIONS.includes(action);
  const event = m.events[action];
  const decl: string[] = [
    `label: { es: ${q(label(m, action, 'es'))}, en: ${q(label(m, action, 'en'))} },`,
    `kind: ${q(action === 'index' || action === 'show' ? 'read' : 'change')},`,
    isRow ? `record: ${q(m.name)},` : '',
    Object.keys(input).length > 0 ? `input: { ${Object.entries(input).map(([k, v]) => `${key(k)}: ${q(v)}`).join(', ')} },` : '',
    `who: ${whoOf(m, action)},`,
    `risk: ${q(risk)},`,
    `undone_by: ${q(undone)},`,
    (action === 'store' || action === 'update') && m.spec.policy?.approval?.[action] !== undefined ? `approval: ${q(m.spec.policy.approval[action] ?? '')},` : '',
    `route: ${q(`${METHOD[action]} /api/${m.resource}${isRow ? '/:id' : ''}`)},`,
    event !== undefined ? `events: ${q(event)},` : '',
  ].filter((l) => l !== '');
  const options = [`method: ${q(METHOD[action])}`, isRow ? 'record: true' : '', action === 'index' ? "query: ['page', 'per_page', 'q']" : ''].filter((o) => o !== '');
  return [`formRequestAction(${q(crudActionId(m, action))}, {`, ...decl.map((l) => `  ${l}`), `}, ${requestClass(m, action)}, { ${options.join(', ')} }),`];
}

// ── app.json → actions (M6) ─────────────────────────────────────────────

const pascal = (snakeName: string): string => snakeName.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

/** `bookings.confirm_booking` → `BookingsConfirmBookingAction` (unique: the id is). */
export function actionConst(id: string): string {
  const [module = '', name = ''] = id.split('.');
  return `${pascal(module)}${pascal(name)}Action`;
}

/** `app/actions/bookings/ConfirmBookingAction.ts`. */
export function actionPath(id: string): string {
  const [module = '', name = ''] = id.split('.');
  return `app/actions/${module.replace(/_/g, '-')}/${pascal(name)}Action.ts`;
}

/** A JSON value as a TypeScript literal in the house style (single quotes, bare keys). */
function literal(value: unknown): string {
  if (typeof value === 'string') return q(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value);
  if (Array.isArray(value)) return `[${value.map(literal).join(', ')}]`;
  if (typeof value === 'object') return `{ ${Object.entries(value as Record<string, unknown>).map(([k, v]) => `${key(k)}: ${literal(v)}`).join(', ')} }`;
  return 'undefined';
}

/** The declaration as written in app.json, one key per line. */
function declarationLines(spec: ActionSpec): string[] {
  return Object.entries(spec).map(([k, v]) => `${key(k)}: ${literal(v)},`);
}

/** One declared action: its contract (generated) and its code (huecos). */
export function customActionFile(app: AppSpec, id: string, spec: ActionSpec): GeneratedFile {
  const name = actionConst(id);
  const model = spec.record !== undefined ? allModels(app).find((m) => m.name === spec.record) : undefined;
  const attrs = model !== undefined ? `${model.name}Attrs` : null;
  const load: string[] = [];
  if (model !== undefined && attrs !== null) {
    const owner = spec.who.owner === true && model.owner !== null ? `.ownedBy(${q(model.owner)}, call.principal.id ?? 0)` : '';
    const soft = model.softDeletes ? ".whereNull('deleted_at')" : '';
    load.push(
      '  // The row, filtered by its owner when who.owner: someone else\'s row is a 404 (generated; not a hueco).',
      `  async load(call, id): Promise<${attrs} | null> {`,
      '    const db = call.context.container.make(dbTokens.database);',
      `    return ${model.name}.query<${attrs}>(db)${owner}${soft}.where('id', Number(id)).first();`,
      '  },',
    );
  } else if (spec.record !== undefined) {
    // A record of the app's own tables (0.2.5): its row is the app's code; none found is a 404.
    load.push(
      `  // The ${spec.record} row \`id\` names, or null (a 404, the same for someone else's and a missing one).`,
      '  async load(call, id): Promise<unknown> {',
      `    // @hueco ${id}.load`,
      '    void call;',
      '    void id;',
      '    return null;',
      '    // @fin-hueco',
      '  },',
    );
  }
  // Beyond `who`, before the input is validated (0.2.5): a team permission, the row's own rule. false is a 403.
  const authorize: string[] = [
    '  async authorize(call, record) {',
    `    // @hueco ${id}.authorize`,
    '    void call;',
    '    void record;',
    '    return true;',
    '    // @fin-hueco',
    '  },',
  ];
  // What a person confirming it outside the screen sees (risk review/confirm, 0.2.6): the page's name, not its id.
  const preview: string[] = spec.risk === 'safe' ? [] : [
    '  async preview(call, input, record) {',
    `    // @hueco ${id}.preview`,
    '    void call;',
    '    void record;',
    `    return { action: '${id}', input };`,
    '    // @fin-hueco',
    '  },',
  ];
  const lines: Lines = [
    GENERATED_HEADER,
    "import { defineAction } from '@solobrand/actions';",
    "import { AppError } from '@solobrand/core';",
    model !== undefined ? "import { dbTokens } from '@solobrand/db';" : null,
    "import type { HttpContext } from '@solobrand/http';",
    model !== undefined && attrs !== null ? importLine(`../../models/${model.name}.js`, [model.name], [attrs]) : null,
    '',
    `/** ${spec.label.en} — app.json → actions → ${id}. The contract is generated; the code goes in the huecos. */`,
    `export const ${name} = defineAction<HttpContext${attrs !== null ? `, ${attrs}` : ''}>(${q(id)}, {`,
    ...declarationLines(spec).map((l) => `  ${l}`),
    '}, {',
    ...load,
    ...authorize,
    ...preview,
    '  async handle(call, input, record) {',
    `    // @hueco ${id}.handle`,
    "    throw new AppError('internal', 'errors.not_implemented', { params: { front: " + q(id) + ' } });',
    '    // @fin-hueco',
    '  },',
    '});',
  ];
  return { path: actionPath(id), contents: render(lines), kind: 'generated', generator: 'actions' };
}

/** `app/routes/actions.ts`: the screen route of every declared action that has one. */
export function actionRoutesFile(app: AppSpec): GeneratedFile | null {
  const routed = Object.entries(app.actions ?? {}).filter(([, spec]) => spec.route !== undefined);
  if (routed.length === 0) return null;
  const register = (id: string, spec: ActionSpec): string => {
    const [method = 'POST', path = '/'] = (spec.route ?? '').split(' ');
    const mw = spec.middleware ?? [];
    // A binary action's route takes its file's cap (P26-22-P6).
    const cap = spec.body_limit ?? spec.binary?.max_bytes;
    const limit = cap !== undefined ? `.bodyLimit(${cap})` : '';
    return `r.${method.toLowerCase()}(${q(path)}, screenAction(${actionConst(id)}))${mw.length > 0 ? `.middleware(${mw.map(q).join(', ')})` : ''}${limit};`;
  };
  const pub = routed.filter(([, spec]) => spec.who.public === true);
  // A buyer action (0.2.5): the buyers' own session (`buyer`), and the request's buyer is who calls.
  const buyers = routed.filter(([, spec]) => spec.who.public !== true && spec.who.buyer === true);
  const priv = routed.filter(([, spec]) => spec.who.public !== true && spec.who.buyer !== true);
  const buyerRoute = (id: string, spec: ActionSpec): string => register(id, spec).replace(`screenAction(${actionConst(id)})`, `screenAction(${actionConst(id)}, requestRunnerOptions, buyerOrSession(currentBuyer))`);
  const lines: Lines = [
    GENERATED_HEADER,
    buyers.length > 0 ? "import { buyerOrSession, requestRunnerOptions, screenAction } from '@solobrand/actions';" : "import { screenAction } from '@solobrand/actions';",
    buyers.length > 0 ? "import { currentBuyer } from '@solobrand/buyers';" : null,
    "import type { Router } from '@solobrand/http';",
    ...routed.map(([id]) => `import { ${actionConst(id)} } from ${q(`../${actionPath(id).slice('app/'.length).replace(/\.ts$/, '.js')}`)};`),
    '',
    '/** The screen routes of the actions app.json declares (a session; keys use the app\'s MCP). */',
    'export function actionRoutes(router: Router): void {',
    pub.length > 0 ? ['  router.group({}, (r) => {', ...pub.map(([id, spec]) => `    ${register(id, spec)}`), '  });'] : null,
    priv.length > 0 ? ["  router.group({ middleware: ['auth'] }, (r) => {", ...priv.map(([id, spec]) => `    ${register(id, spec)}`), '  });'] : null,
    buyers.length > 0 ? ["  router.group({ middleware: ['buyer'] }, (r) => {", ...buyers.map(([id, spec]) => `    ${buyerRoute(id, spec)}`), '  });'] : null,
    '}',
  ];
  return { path: 'app/routes/actions.ts', contents: render(lines), kind: 'generated', generator: 'actions' };
}

export function actionsFile(app: AppSpec): GeneratedFile {
  const models = allModels(app);
  const imports: string[] = [];
  const body: (string | Lines)[] = [];
  for (const m of models) {
    for (const action of m.actions) {
      const cls = requestClass(m, action);
      imports.push(`import { ${cls} } from ${q(`./http/requests/${m.kebab}/${cls}.js`)};`);
      body.push(entry(m, action).map((l) => `  ${l}`));
    }
  }
  for (const id of Object.keys(app.actions ?? {})) {
    imports.push(`import { ${actionConst(id)} } from ${q(`./${actionPath(id).slice('app/'.length).replace(/\.ts$/, '.js')}`)};`);
    body.push(`  ${actionConst(id)},`);
  }
  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/actions', models.some((m) => m.actions.length > 0) ? ['formRequestAction'] : [], ['RegisteredAction']),
    "import type { HttpContext } from '@solobrand/http';",
    ...imports,
    '',
    '/**',
    ' * Every action of the app (the CRUD of app.json and its `actions`), for the action runner: the app\'s MCP and',
    ' * SoloBrand call them through it; the screen keeps calling their routes.',
    ' */',
    'export const actions: readonly RegisteredAction<HttpContext>[] = [',
    ...body,
    '];',
  ];
  return { path: ACTIONS_PATH, contents: render(lines), kind: 'generated', generator: 'actions' };
}

// ── tests/actions.contract.test.ts (M7) ─────────────────────────────────

export const ACTIONS_CONTRACT_TEST_PATH = 'tests/actions.contract.test.ts';

/** A plugin's own exemptions (plugin.json `actions_exempt`, P24-323), read from the composition: `sb generate --plugins` is enough. */
const PLUGIN_EXEMPTIONS: Lines = [
  '    // A plugin exempts only its own webhooks: mounted by it, behind its gate (off: 404) and nothing else, and no action.',
  '    for (const e of pluginExemptions(plugins)) {',
  '      const own = routes.find((r) => `${r.method} ${r.path}` === e.route && pluginExempts(plugins, r));',
  '      expect(own, `${e.plugin} exempts ${e.route} but does not register it, or not without a session`).toBeDefined();',
  '      if (own !== undefined) expect(adaptedAction(own.handler, actions), `${e.plugin} exempts ${e.route}, which is an action`).toBeNull();',
  '    }',
];

/**
 * The contract test of every action, generated from the declarations (design §3.7.2–3): the lock at
 * run time (every registered route that writes adapts a registered action, by identity), a whole
 * catalog, and for each action the gates that hold before any of its code runs.
 */
export function actionsContractTest(app: AppSpec): GeneratedFile {
  const exempt = Object.keys(app.actions_exempt ?? {});
  // app.json `storage.public` (0.2.9): the app's own storage provider is wired with exactly that list.
  const publicPrefixes = app.storage?.public;
  const storageImports: string[] = publicPrefixes === undefined ? [] : [
    "import { createApplication, generateAppKey } from '@solobrand/core';",
    "import { storageToken } from '@solobrand/storage';",
    "import { appStorageProvider } from '../app/providers/StorageServiceProvider.js';",
  ];
  const storageTest: string[] = publicPrefixes === undefined ? [] : [
    '',
    "  it('the bucket serves to anyone only the prefixes of app.json storage.public (0.2.9)', async () => {",
    '    // A bucket that holds nothing: only which keys the app calls public is checked here.',
    '    const bucket = { put: async () => null, get: async () => null, head: async () => null, delete: async () => undefined, list: async () => ({ objects: [], truncated: false }) };',
    '    const app = createApplication({ env: { FILES: bucket, APP_KEY: generateAppKey() }, providers: [appStorageProvider()] });',
    '    await app.boot();',
    '    const storage = app.make(storageToken);',
    "    expect(typeof storage.isPublic, 'app/providers/StorageServiceProvider.ts passes app.json storage.public to storageProvider').toBe('function');",
    '    for (const prefix of PUBLIC) expect(storage.isPublic?.(`${prefix}a.png`), prefix).toBe(true);',
    "    expect(storage.isPublic?.('not-public-by-default/a.png')).toBe(false);",
    "    for (const prefix of PUBLIC) expect(storage.isPublic?.(`${prefix}../a.png`), prefix).toBe(false);",
    '  });',
  ];
  const lines: Lines = [
    GENERATED_HEADER,
    "import { readFileSync } from 'node:fs';",
    "import { adaptedAction, catalogProblems, createActionRunner, type ActionPrincipal } from '@solobrand/actions';",
    "import { createRouter, type HttpContext } from '@solobrand/http';",
    "import { pluginExemptions, pluginExempts, registerPluginRoutes } from '@solobrand/plugins';",
    "import { describe, expect, it } from 'vitest';",
    "import { actions as appActions } from '../app/actions.generated.js';",
    "import { plugins } from '../app/plugins.generated.js';",
    "// The kernel's own routes function: the whole API the app mounts (its modules' routes included).",
    "import { appRoutes } from '../app/kernel.js';",
    ...storageImports,
    '',
    ...(publicPrefixes === undefined ? [] : ['/** app.json `storage.public`: the only key prefixes of the bucket served to anyone. */', `const PUBLIC: readonly string[] = [${publicPrefixes.map(q).join(', ')}];`]),
    '/** app.json `actions_exempt`: write routes that are not actions on purpose. */',
    `const EXEMPT: readonly string[] = [${exempt.map(q).join(', ')}];`,
    "const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);",
    '',
    '/** The baseline of an app that predates actions (only shrinks; none when absent or unreadable). */',
    'function baseline(): string[] {',
    '  try {',
    "    // Tests run from the app's root (vitest's root).",
    "    const parsed = JSON.parse(readFileSync('.solobrand/actions-baseline.json', 'utf8')) as { version?: unknown; routes?: unknown };",
    "    return parsed.version === 1 && Array.isArray(parsed.routes) ? parsed.routes.filter((r): r is string => typeof r === 'string') : [];",
    '  } catch {',
    '    return [];',
    '  }',
    '}',
    '',
    "const guest: ActionPrincipal = { kind: 'guest', id: null, scopes: '*', via: { kind: 'app' } };",
    "const session: ActionPrincipal = { kind: 'user', id: 1, scopes: '*', via: { kind: 'app' } };",
    "const bareKey: ActionPrincipal = { kind: 'user', id: 1, scopes: [], via: { kind: 'app' } };",
    '// No context: every gate below holds before an action reads its context or runs its code.',
    'const none = null as unknown as HttpContext;',
    "// The app's actions and every plugin's: one catalog, one lock (SB·6b).",
    'const actions = [...appActions, ...plugins.actions];',
    'const ids = actions.map((a) => a.declaration.id);',
    '// The gates are checked as if every plugin were on; the plugin gate itself has its own case.',
    'const on = async (): Promise<boolean> => true;',
    '',
    "describe('actions contract (generated from app.json)', () => {",
    "  it('the catalog is whole: unique ids, every undone_by declared', () => {",
    '    expect(catalogProblems(actions.map((a) => a.declaration))).toEqual([]);',
    '  });',
    '',
    "  it('every route that writes, the app\\'s and its plugins\\', adapts a registered action (or is exempt, or in the baseline)', () => {",
    '    const router = createRouter();',
    '    appRoutes(router);',
    '    // Exactly what pluginsProvider mounts: routes, publicRoutes and the routes of plugin actions.',
    '    registerPluginRoutes(plugins, router);',
    '    const allowed = new Set([...EXEMPT, ...baseline()]);',
    '    const routes = router.routes();',
    '    const loose = routes.filter((r) => WRITES.has(r.method) && adaptedAction(r.handler, actions) === null && !allowed.has(`${r.method} ${r.path}`) && !pluginExempts(plugins, r));',
    '    expect(loose.map((r) => `${r.method} ${r.path}`)).toEqual([]);',
    '    // Every exemption names a route the app mounts that writes and is no action: a stale one would exempt a new route of that name.',
    "    const mounted = new Map<string, (typeof routes)[number]>(routes.map((r) => [`${r.method} ${r.path}`, r]));",
    '    for (const route of EXEMPT) {',
    '      const r = mounted.get(route);',
    "      expect(r, `${route} is exempt in app.json but no route of the app has it`).toBeDefined();",
    "      if (r !== undefined) expect(adaptedAction(r.handler, actions), `${route} is exempt in app.json but it is an action`).toBeNull();",
    '    }',
    ...PLUGIN_EXEMPTIONS,
    '    // A route marked with an action adapts exactly that one.',
    '    for (const r of routes) if (r.action !== null) expect(adaptedAction(r.handler, actions), `${r.method} ${r.path}`).toBe(r.action);',
    '  });',
    '',
    "  it.each(ids)('%s: a guest, a key without its scope, a session on the MCP and an unsigned SoloBrand call are refused first', async (id) => {",
    '    const runner = createActionRunner<HttpContext>({ actions, active: on });',
    '    const decl = actions.find((a) => a.declaration.id === id)?.declaration;',
    '    if (decl === undefined) throw new Error(id);',
    "    const run = (principal: ActionPrincipal, surface: 'ui' | 'mcp' | 'solobrand') => runner.run(id, {}, { principal, surface, context: none });",
    '    if (decl.who.public !== true) {',
    "      expect((await run(guest, 'ui')).error?.code).toBe(decl.surfaces.includes('ui') ? 'unauthenticated' : 'surface_off');",
    '      // A team key reaches only what a team member may (an action for buyers alone is forbidden to it, scope or not).',
    '      const teamMay = decl.who.user === true || decl.who.owner === true || decl.who.permission !== undefined || (decl.who.scope !== undefined && decl.who.buyer !== true);',
    "      expect((await run(bareKey, 'mcp')).error?.code).toBe(!decl.surfaces.includes('mcp') ? 'surface_off' : teamMay ? 'key_scope' : 'forbidden');",
    '    }',
    "    expect((await run(session, 'mcp')).error?.code).toBe('surface_off');",
    "    expect((await run(session, 'solobrand')).error?.code).toBe('surface_off');",
    '  });',
    '',
    "  it('an action of a plugin does not exist while the plugin is off', async () => {",
    '    const runner = createActionRunner<HttpContext>({ actions, active: async (d) => d.plugin === null });',
    '    for (const a of actions.filter((x) => x.declaration.plugin !== null)) {',
    "      expect((await runner.run(a.declaration.id, {}, { principal: session, surface: 'ui', context: none })).error?.code).toBe('unknown_action');",
    '    }',
    '  });',
    '',
    "  it('tools/list never shows a key what its scopes do not allow', async () => {",
    '    const runner = createActionRunner<HttpContext>({ actions, active: on });',
    "    const shown = await runner.available({ principal: bareKey, surface: 'mcp', context: none });",
    "    expect(shown.filter((d) => d.who.public !== true).map((d) => d.id)).toEqual([]);",
    "    expect(shown.filter((d) => d.credits !== 'none').map((d) => d.id)).toEqual([]);",
    '  });',
    ...storageTest,
    '});',
  ];
  return { path: ACTIONS_CONTRACT_TEST_PATH, contents: render(lines), kind: 'generated', generator: 'actions' };
}
