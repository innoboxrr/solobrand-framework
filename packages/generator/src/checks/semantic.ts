/**
 * Semantic security checks (P24-180): what a generated file guarantees by its skeleton, checked on
 * the code itself, so it still holds once the app adopts the file (ownership@1) or writes its own.
 *
 *  route_unauthenticated  a resource of an app.json model outside a group with the `auth` (or
 *                         `buyer`) middleware, for actions app.json does not declare public; and,
 *                         in an adopted routes file or under --strict, any hand route outside
 *                         `auth`/`buyer` that app.json `public.routes` does not list.
 *  key_route_unscoped     (--strict) a hand route behind `auth:token` with no `scope:<x>`: any key enters.
 *  request_unauthorized   a FormRequest whose `authorize` returns `true` outright: an app.json
 *                         model's non-public action always; under --strict, any request that
 *                         app.json `public.requests` does not list.
 *  mass_assignment        a FormRequest that writes its raw input (`input`, `ctx.body()`) without
 *                         `pick(…)`, or a model whose `fillable` lists its owner column.
 *  policy_permissive      an owned model's policy whose show/update/destroy ability does not check
 *                         the owner (`owns(…)` or the owner column).
 *  fk_unscoped            a write request whose rule for a key to an owned model lacks `ownedBy(…)`:
 *                         a row could point at another user's row.
 *  query_unscoped         an owned model's request that lists without `.ownedBy(owner, …)`, writes
 *                         (`update`/`delete`) without it, or inserts without setting the owner.
 *  security_tests_missing an adopted test file that lost a security test the generator writes
 *                         (401 for a guest, 404 for another user, owner from the session, keys
 *                         to the same user's rows).
 *
 * A finding is an error in an adopted file (the app took the framework's file and must keep what it
 * promised) and everywhere under `--strict` (SoloBrand's push check: what is open is declared in
 * app.json), and advisory in the app's own code otherwise. It reads TypeScript with `typescript`
 * (the app's, or the verifier's); without it, one advisory `semantic_unchecked`.
 */
import type { ActionSpec } from '@solobrand/actions';
import { parsePluginManifest } from '@solobrand/plugins';
import type ts from 'typescript';
import type { AppSpec, FileSystem, GeneratedFile, Manifest } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { modelInfo, type ModelInfo } from '../pieces/backend/info.js';
import { requestClass } from '../pieces/backend/requests.js';
import { ACTIONS_BASELINE } from '../ownership/ownership.js';
import { takesAnyKey } from './key-routes.js';
import { finding, type CheckFinding } from './support.js';
import type { GeneratorMessageKey } from '../spec/messages.js';

type Ts = typeof ts;

async function loadTypeScript(): Promise<Ts | null> {
  try {
    const mod = (await import('typescript')) as unknown as { default?: Ts } & Ts;
    return mod.default ?? mod;
  } catch {
    return null;
  }
}

const ACTIONS: Readonly<Record<string, string>> = { Index: 'index', Show: 'show', Store: 'store', Update: 'update', Destroy: 'destroy' };
const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'any', 'options']);

function lineOf(source: ts.SourceFile, node: ts.Node): number {
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}

/** Middleware that admits only a signed-in principal: the app's members (`auth`) or its buyers (`buyer`). */
const SIGNED_IN = (name: string): boolean => name === 'auth' || name.startsWith('auth:') || name === 'buyer';

/** Whether `node` sits inside `x.group({ middleware: [..., 'auth' | 'buyer', ...] }, …)`. */
function insideAuth(t: Ts, node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (!t.isCallExpression(n) || !t.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'group') continue;
    const options = n.arguments[0];
    if (options === undefined || !t.isObjectLiteralExpression(options)) continue;
    for (const p of options.properties) {
      if (!t.isPropertyAssignment(p) || !t.isIdentifier(p.name) || p.name.text !== 'middleware' || !t.isArrayLiteralExpression(p.initializer)) continue;
      if (p.initializer.elements.some((e) => t.isStringLiteralLike(e) && SIGNED_IN(e.text))) return true;
    }
  }
  return false;
}

/** The prefixes of the groups around `node` in this file, outermost first, joined with `path`. */
function fullPath(t: Ts, node: ts.Node, path: string): string {
  const parts: string[] = [path];
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (!t.isCallExpression(n) || !t.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'group') continue;
    const options = n.arguments[0];
    if (options === undefined || !t.isObjectLiteralExpression(options)) continue;
    for (const p of options.properties) if (t.isPropertyAssignment(p) && t.isIdentifier(p.name) && p.name.text === 'prefix' && t.isStringLiteralLike(p.initializer)) parts.unshift(p.initializer.text);
  }
  const joined = `/${parts.join('/')}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

/** What one file is judged with. */
interface Judge {
  readonly t: Ts;
  readonly path: string;
  readonly source: ts.SourceFile;
  readonly models: readonly ModelInfo[];
  readonly report: (f: CheckFinding) => void;
  /** Adopted, or --strict: hand routes and requests of no model are judged too. */
  readonly all: boolean;
  readonly publicRoutes: ReadonlySet<string>;
  readonly publicRequests: ReadonlySet<string>;
  /** Write routes that may stay outside an action: app.json `actions_exempt` and the baseline (M8). */
  readonly writesAllowed: ReadonlySet<string>;
  /** Every literal write route seen (to tell baseline entries that no longer exist). */
  readonly writesSeen: Set<string>;
}

function propertyNames(t: Ts, node: ts.Expression | undefined): string[] {
  if (node === undefined || !t.isObjectLiteralExpression(node)) return [];
  return node.properties.flatMap((p) => (p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) ? [p.name.text] : []));
}

const WRITE_VERBS = new Set(['post', 'put', 'patch', 'delete', 'any']);

const RESOURCE_WRITES = new Set(['store', 'update', 'destroy']);

/** Local names bound by `import { … } from <module>` in a file: imported name → local names (and namespaces as `*`). */
function importsOf(t: Ts, source: ts.SourceFile, types = false): Map<string, { module: string; imported: string }> {
  const out = new Map<string, { module: string; imported: string }>();
  for (const st of source.statements) {
    if (!t.isImportDeclaration(st) || !t.isStringLiteralLike(st.moduleSpecifier) || st.importClause === undefined || (st.importClause.isTypeOnly && !types)) continue;
    const module = st.moduleSpecifier.text;
    const bindings = st.importClause.namedBindings;
    if (bindings === undefined) continue;
    if (t.isNamespaceImport(bindings)) out.set(bindings.name.text, { module, imported: '*' });
    else for (const el of bindings.elements) if (!el.isTypeOnly || types) out.set(el.name.text, { module, imported: (el.propertyName ?? el.name).text });
  }
  return out;
}

/**
 * `screenAction(…)` imported from @solobrand/actions in this file (SB·6b: never by its name alone —
 * a local function called that would pass).
 */
function isActionAdapter(t: Ts, handler: ts.Expression | undefined, imports: Map<string, { module: string; imported: string }>): boolean {
  if (handler === undefined || !t.isCallExpression(handler)) return false;
  const callee = handler.expression;
  if (t.isIdentifier(callee)) {
    const bound = imports.get(callee.text);
    return bound !== undefined && bound.module === '@solobrand/actions' && bound.imported === 'screenAction';
  }
  if (t.isPropertyAccessExpression(callee) && t.isIdentifier(callee.expression) && callee.name.text === 'screenAction') {
    const bound = imports.get(callee.expression.text);
    return bound !== undefined && bound.module === '@solobrand/actions' && bound.imported === '*';
  }
  return false;
}

/** A relative import from `from` (a repository path), resolved to a repository path; null when not relative. */
function resolveImport(from: string, module: string): string | null {
  if (!module.startsWith('./') && !module.startsWith('../')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const seg of module.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

/** `Store<Model>Request` imported from THE generated request (app/http/requests/…) of a model that declares that action. */
function isGeneratedRequest(t: Ts, file: string, value: ts.Expression, model: ModelInfo | undefined, action: string, imports: Map<string, { module: string; imported: string }>): boolean {
  if (model === undefined || !model.actions.includes(action as never) || !t.isIdentifier(value)) return false;
  const cls = requestClass(model, action as never);
  const bound = imports.get(value.text);
  return bound !== undefined && bound.imported === cls && resolveImport(file, bound.module) === `app/http/requests/${model.kebab}/${cls}.js`;
}

function checkRoutes({ t, path, source, models, report, all, publicRoutes, writesAllowed, writesSeen }: Judge): void {
  const imports = importsOf(t, source);
  const dynamic = (node: ts.Node, method: string): void =>
    report(finding('write_route_not_action', path, 'generator.finding.write_route_dynamic', { method: method.toUpperCase() }, lineOf(source, node)));
  const visit = (node: ts.Node): void => {
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (method === 'resource' && !insideAuth(t, node)) {
        const name = node.arguments[0];
        const model = name !== undefined && t.isStringLiteralLike(name) ? models.find((m) => m.resource === name.text) : undefined;
        const open = propertyNames(t, node.arguments[1]).filter((a) => model === undefined || !model.publicActions.includes(a as never));
        if (open.length > 0) report(finding('route_unauthenticated', path, 'generator.finding.route_unauthenticated', { route: name !== undefined && t.isStringLiteralLike(name) ? name.text : '?', actions: open.join(', ') }, lineOf(source, node)));
      } else if (all && VERBS.has(method) && node.arguments.length >= 2 && t.isStringLiteralLike(node.arguments[0] as ts.Expression) && !insideAuth(t, node)) {
        const route = `${method.toUpperCase()} ${fullPath(t, node, (node.arguments[0] as ts.StringLiteral).text)}`;
        if (!publicRoutes.has(route)) report(finding('route_unauthenticated', path, 'generator.finding.route_not_public', { route }, lineOf(source, node)));
      }
      // M8: every route that writes is the adapter of a declared action (the CRUD's generated
      // requests through `resource` are), exempt on purpose in app.json, or in the baseline.
      if (all) lockWrite({ t, path, source, report, writesAllowed, writesSeen, imports }, node, method);
      if (all) lockKeys(t, path, source, report, node, method);
      if (all && method === 'resource') {
        const name = node.arguments[0];
        const model = name !== undefined && t.isStringLiteralLike(name) ? models.find((m) => m.resource === name.text) : undefined;
        const map = node.arguments[1];
        if (map === undefined || !t.isObjectLiteralExpression(map)) dynamic(node, 'resource');
        else
          for (const p of map.properties) {
            const action = p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) ? p.name.text : null;
            if (action === null || !t.isPropertyAssignment(p)) {
              dynamic(p, 'resource');
              continue;
            }
            if (!RESOURCE_WRITES.has(action)) continue;
            if (!isGeneratedRequest(t, path, p.initializer, model, action, imports)) {
              report(finding('write_route_not_action', path, 'generator.finding.write_route_not_action', { route: `${action} ${name !== undefined && t.isStringLiteralLike(name) ? name.text : '?'}` }, lineOf(source, p)));
            }
          }
      }
    } else if (all && t.isCallExpression(node) && t.isElementAccessExpression(node.expression)) {
      // `r['post'](…)` or `r[verb](…)`: a route the check cannot name is refused.
      const key = node.expression.argumentExpression;
      const verb = t.isStringLiteralLike(key) ? key.text : '?';
      if (verb === '?' || VERBS.has(verb) || verb === 'resource') dynamic(node, verb);
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}

/** `auth:token` alone takes every key: a route or a resource behind it names its scope. */
function lockKeys(t: Ts, path: string, source: ts.SourceFile, report: Judge['report'], node: ts.CallExpression, method: string): void {
  if ((!VERBS.has(method) && method !== 'resource') || node.arguments.length < 2 || !takesAnyKey(t, node)) return;
  const first = node.arguments[0] as ts.Expression;
  const route = t.isStringLiteralLike(first) ? fullPath(t, node, first.text) : '?';
  report(finding('key_route_unscoped', path, 'generator.finding.key_route_unscoped', { route: method === 'resource' ? route : `${method.toUpperCase()} ${route}` }, lineOf(source, node)));
}

type WriteLock = Pick<Judge, 't' | 'path' | 'source' | 'report' | 'writesAllowed' | 'writesSeen'> & { readonly imports: ReturnType<typeof importsOf> };

/** Write routes seen as the adapter of an action (`screenAction(…)`): an exemption for one is stale (0.2.8). */
const actionWrites = new WeakMap<Set<string>, Set<string>>();

/** M8, one route: `r.post('/x', h)` is an action adapter, exempt, or baselined; a path it cannot read never is. */
function lockWrite({ t, path, source, report, writesAllowed, writesSeen, imports }: WriteLock, node: ts.CallExpression, method: string): void {
  if (!WRITE_VERBS.has(method) || node.arguments.length < 2) return;
  const first = node.arguments[0] as ts.Expression;
  // A path the check cannot read is never exempt (SB·6b): it could be anything.
  if (!t.isStringLiteral(first) && !t.isNoSubstitutionTemplateLiteral(first)) {
    report(finding('write_route_not_action', path, 'generator.finding.write_route_dynamic', { method: method.toUpperCase() }, lineOf(source, node)));
    return;
  }
  const route = `${method.toUpperCase()} ${fullPath(t, node, first.text)}`;
  writesSeen.add(route);
  if (isActionAdapter(t, node.arguments[1], imports)) {
    const adapters = actionWrites.get(writesSeen) ?? new Set<string>();
    adapters.add(route);
    actionWrites.set(writesSeen, adapters);
  }
  if (!isActionAdapter(t, node.arguments[1], imports) && !writesAllowed.has(route)) report(finding('write_route_not_action', path, 'generator.finding.write_route_not_action', { route }, lineOf(source, node)));
}

/** One plugin's `actions_exempt` (P24-323), and what its code says of each route. */
interface PluginExemptions {
  readonly reasons: ReadonlyMap<string, string>;
  /** `limit:<name>` of each limit it declares: the only middleware an exempt route may name. */
  readonly limits: ReadonlySet<string>;
  /** Route → what is wrong with it, or null; absent: never registered. */
  readonly seen: Map<string, 'plugin_exempt_guarded' | 'plugin_exempt_is_action' | null>;
}

/** `actions_exempt` of every plugin, by folder. An invalid plugin.json exempts nothing (the plugin checks refuse it). */
async function pluginExemptions(fs: FileSystem, root: string): Promise<Map<string, PluginExemptions>> {
  const out = new Map<string, PluginExemptions>();
  for (const path of (await listFiles(fs, root, 'plugins')).filter((p) => /^plugins\/[^/]+\/plugin\.json$/.test(p))) {
    let json: unknown;
    try {
      json = JSON.parse((await fs.read(joinPath(root, path))) ?? 'null');
    } catch {
      continue;
    }
    const parsed = parsePluginManifest(json);
    const folder = path.split('/')[1] ?? '';
    if (parsed.ok && parsed.manifest.id === folder && parsed.manifest.actions_exempt !== undefined) out.set(folder, { reasons: new Map(Object.entries(parsed.manifest.actions_exempt)), limits: new Set(Object.keys(parsed.manifest.limits ?? {}).map((n) => `limit:${n}`)), seen: new Map() });
  }
  return out;
}

/** The plugins' actions with `public_credits`, and the migrations that keep one on where it already was. */
async function publicCreditActions(fs: FileSystem, root: string): Promise<{ readonly id: string; readonly actions: readonly (readonly [string, ActionSpec])[]; readonly continues: readonly string[] }[]> {
  const out = [];
  const files = await listFiles(fs, root, 'plugins');
  for (const path of files.filter((p) => /^plugins\/[^/]+\/plugin\.json$/.test(p))) {
    const id = path.split('/')[1] ?? '';
    let json: unknown;
    try {
      json = JSON.parse((await fs.read(joinPath(root, path))) ?? 'null');
    } catch {
      continue;
    }
    const parsed = parsePluginManifest(json); // one that does not parse fails before this
    const actions = Object.entries(parsed.ok ? (parsed.manifest.actions ?? {}) : {}).filter(([, spec]) => spec.public_credits !== undefined);
    const continues: string[] = [];
    for (const file of files.filter((p) => p.startsWith(`plugins/${id}/`) && CODE.test(p) && !TEST.test(p))) if ((await fs.read(joinPath(root, file)))?.includes('continuePublicCredits')) continues.push(file);
    if (actions.length > 0 || continues.length > 0) out.push({ id, actions, continues });
  }
  return out;
}

const CHAIN_FREE = new Set(['name', 'bodyLimit']);

/** Nothing on this route signs anyone in, and everything around it is written so that the check can tell. */
function runsBare(t: Ts, node: ts.CallExpression, limits: ReadonlySet<string>): boolean {
  const ownLimits = (names: readonly ts.Expression[]): boolean => names.every((n) => t.isStringLiteralLike(n) && limits.has(n.text));
  // Its own chain: `.name(…)`, `.bodyLimit(…)`, `.middleware('limit:<its own>')`; then nobody keeps the definition to add to it later.
  let end: ts.Node = node;
  while (t.isPropertyAccessExpression(end.parent) && t.isCallExpression(end.parent.parent) && end.parent.parent.expression === end.parent) {
    const step = end.parent.name.text;
    const call = end.parent.parent;
    if (!CHAIN_FREE.has(step) && !(step === 'middleware' && ownLimits(call.arguments))) return false;
    end = call;
  }
  if (!t.isExpressionStatement(end.parent) && !(t.isArrowFunction(end.parent) && end.parent.body === end)) return false;
  // Its groups: literal options, `prefix` and `name` as text, `middleware` only its own limits; and no function in
  // between that a group elsewhere could be given (`r.group({ middleware: ['auth'] }, helper)`).
  const entry = (n: ts.Node): boolean => (t.isPropertyAssignment(n) || t.isMethodDeclaration(n)) && (t.isIdentifier(n.name) || t.isStringLiteralLike(n.name)) && (n.name.text === 'routes' || n.name.text === 'publicRoutes');
  for (let n: ts.Node | undefined = end.parent; n !== undefined; n = n.parent) {
    if (entry(n)) return true;
    if (t.isFunctionLike(n) && !entry(n.parent) && !(t.isCallExpression(n.parent) && t.isPropertyAccessExpression(n.parent.expression) && n.parent.expression.name.text === 'group' && (n.parent.arguments[1] as ts.Node) === n)) return false;
    if (!t.isCallExpression(n) || !t.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'group') continue;
    const options = n.arguments[0];
    if (options === undefined || !t.isObjectLiteralExpression(options)) return false;
    for (const p of options.properties) {
      if (t.isPropertyAssignment(p) && t.isIdentifier(p.name) && p.name.text === 'middleware' && t.isArrayLiteralExpression(p.initializer) && ownLimits(p.initializer.elements)) continue;
      if (!t.isPropertyAssignment(p) || !t.isIdentifier(p.name) || !['prefix', 'name'].includes(p.name.text) || !t.isStringLiteralLike(p.initializer)) return false;
    }
  }
  return false;
}

/** Notes a registration of a route its plugin exempts; one bad registration spoils the exemption. */
function seeExempt(t: Ts, node: ts.CallExpression, method: string, imports: ReturnType<typeof importsOf>, { reasons, limits, seen }: PluginExemptions): void {
  const first = node.arguments[0];
  if (!WRITE_VERBS.has(method) || node.arguments.length < 2 || first === undefined || !t.isStringLiteralLike(first)) return;
  const route = `${method.toUpperCase()} ${fullPath(t, node, first.text)}`;
  if (!reasons.has(route)) return;
  const wrong = isActionAdapter(t, node.arguments[1], imports) ? 'plugin_exempt_is_action' : runsBare(t, node, limits) ? null : 'plugin_exempt_guarded';
  seen.set(route, seen.get(route) ?? wrong);
}

/**
 * The write lock over a plugin's server code (`plugins/<id>/app/**`): the routes its entry registers
 * in `routes` / `publicRoutes`, the same ones the contract test mounts with `registerPluginRoutes`,
 * so the baseline `sb upgrade` writes holds them too. Only inside those two functions (the rest of a
 * plugin's code has `storage.put(key, …)` and the like, which are no routes) and only the lock: the
 * app/routes checks of app.json models do not apply to a plugin. `routes: someFunction` cannot be
 * read here and is refused like a computed path. A plugin action with a `route` in plugin.json is
 * mounted by the framework and never appears here.
 */
function checkPluginRoutes({ t, path, source, report, writesAllowed, writesSeen }: Judge, exemptions?: PluginExemptions): void {
  const imports = importsOf(t, source);
  const lock: WriteLock = { t, path, source, report, writesAllowed, writesSeen, imports };
  const unreadable = (node: ts.Node, method: string): void =>
    report(finding('write_route_not_action', path, 'generator.finding.write_route_dynamic', { method }, lineOf(source, node)));
  const inRoutes = (node: ts.Node): void => {
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
      if (exemptions !== undefined) seeExempt(t, node, node.expression.name.text, imports, exemptions);
      lockWrite(lock, node, node.expression.name.text);
      lockKeys(t, path, source, report, node, node.expression.name.text);
    } else if (t.isCallExpression(node) && t.isElementAccessExpression(node.expression)) {
      // `r['post'](…)` or `r[verb](…)`: a route the check cannot name is refused.
      const key = node.expression.argumentExpression;
      const verb = t.isStringLiteralLike(key) ? key.text : '?';
      if (verb === '?' || WRITE_VERBS.has(verb)) unreadable(node, verb.toUpperCase());
    }
    t.forEachChild(node, inRoutes);
  };
  const visit = (node: ts.Node): void => {
    if (t.isPropertyAssignment(node) && (t.isIdentifier(node.name) || t.isStringLiteralLike(node.name)) && (node.name.text === 'routes' || node.name.text === 'publicRoutes')) {
      if (t.isArrowFunction(node.initializer) || t.isFunctionExpression(node.initializer)) inRoutes(node.initializer);
      // A function named elsewhere cannot be read here; a list or an object under that name is no entry.
      else if (t.isIdentifier(node.initializer) || t.isPropertyAccessExpression(node.initializer) || t.isCallExpression(node.initializer)) unreadable(node, node.name.text);
      return;
    }
    if (t.isMethodDeclaration(node) && t.isIdentifier(node.name) && (node.name.text === 'routes' || node.name.text === 'publicRoutes')) {
      inRoutes(node);
      return;
    }
    if (t.isShorthandPropertyAssignment(node) && (node.name.text === 'routes' || node.name.text === 'publicRoutes')) {
      unreadable(node, node.name.text);
      return;
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}

/** A parameter written `router: Router`, with `Router` from @solobrand/http: the function registers routes. */
function takesRouter(t: Ts, fn: ts.SignatureDeclarationBase, imports: Map<string, { module: string; imported: string }>): boolean {
  return fn.parameters.some((p) => {
    const type = p.type;
    if (type === undefined || !t.isTypeReferenceNode(type)) return false;
    const name = type.typeName;
    if (t.isIdentifier(name)) {
      const bound = imports.get(name.text);
      return bound !== undefined && bound.module === '@solobrand/http' && bound.imported === 'Router';
    }
    if (t.isQualifiedName(name) && t.isIdentifier(name.left) && name.right.text === 'Router') {
      const bound = imports.get(name.left.text);
      return bound !== undefined && bound.module === '@solobrand/http' && bound.imported === '*';
    }
    return false;
  });
}

/**
 * The write lock over the rest of the app's server code (0.2.7, found by 7.19 in sb-app-1): routes
 * a business module registers (`registerAppModule({ routes(router) { … } })`, looped over by
 * app/routes/api.ts), a function that takes `router: Router`, and `registry.routes(fn)` of a
 * provider. The kernel's `appRoutes` reaches them at run time, and the generated contract test
 * mounts it; this is the same lock read from the source, so `sb verify --strict` sees them before
 * a deploy. A `routes` that names a function defined elsewhere cannot be read here and is refused.
 */
/**
 * Functions whose routes the lock reads where they are written: every function of app/routes (the
 * whole folder is read), and elsewhere in app/ a function that takes `router: Router`. A module's
 * `routes: someFunction` naming one of them is read there, not refused (0.2.8; sb-app-1's
 * `routes: realEstateRoutes`).
 */
function lockedFunctionsOf(t: Ts, path: string, source: ts.SourceFile): Set<string> {
  const types = importsOf(t, source, true);
  const out = new Set<string>();
  const all = path.startsWith('app/routes/');
  for (const st of source.statements) {
    if (t.isFunctionDeclaration(st) && st.name !== undefined && (all || takesRouter(t, st, types))) out.add(st.name.text);
    if (t.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (t.isIdentifier(d.name) && init !== undefined && (t.isArrowFunction(init) || t.isFunctionExpression(init)) && (all || takesRouter(t, init, types))) out.add(d.name.text);
      }
    }
  }
  return out;
}

function checkModuleRoutes(judge: Judge, kernel = false, locked: ReadonlyMap<string, ReadonlySet<string>> = new Map()): void {
  const { t, path, source, report, writesAllowed, writesSeen } = judge;
  const imports = importsOf(t, source);
  const lock: WriteLock = { t, path, source, report, writesAllowed, writesSeen, imports };
  // `import type { Router }` is how a routes function names its parameter.
  const typeImports = importsOf(t, source, true);
  // The names of `router: Router` parameters in this file (`m.routes?.(router)` passes one on).
  const routerParams = new Set<string>();
  const params = (n: ts.Node): void => {
    if ((t.isFunctionDeclaration(n) || t.isArrowFunction(n) || t.isFunctionExpression(n) || t.isMethodDeclaration(n)) && takesRouter(t, n, typeImports)) {
      for (const p of n.parameters) if (t.isIdentifier(p.name)) routerParams.add(p.name.text);
    }
    t.forEachChild(n, params);
  };
  params(source);
  const unreadable = (node: ts.Node, method: string): void =>
    report(finding('write_route_not_action', path, 'generator.finding.write_route_dynamic', { method }, lineOf(source, node)));
  const inRoutes = (node: ts.Node): void => {
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
      lockWrite(lock, node, node.expression.name.text);
      lockKeys(t, path, source, report, node, node.expression.name.text);
    } else if (t.isCallExpression(node) && t.isElementAccessExpression(node.expression)) {
      const key = node.expression.argumentExpression;
      const verb = t.isStringLiteralLike(key) ? key.text : '?';
      if (verb === '?' || WRITE_VERBS.has(verb)) unreadable(node, verb.toUpperCase());
    }
    t.forEachChild(node, inRoutes);
  };
  const isFn = (n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression => n !== undefined && (t.isArrowFunction(n) || t.isFunctionExpression(n));
  const here = lockedFunctionsOf(t, path, source);
  const readElsewhere = (name: string): boolean => {
    if (here.has(name)) return true;
    const bound = imports.get(name);
    const resolved = bound === undefined ? null : resolveImport(path, bound.module);
    if (bound === undefined || resolved === null) return false;
    const base = resolved.replace(/\.(?:js|mjs|cjs|jsx)$/, '');
    return [resolved, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.js`, `${base}.mjs`].some((p) => locked.get(p)?.has(bound.imported) === true);
  };
  const visit = (node: ts.Node): void => {
    // A module's entry: `routes: (router) => …`, `routes(router) { … }`.
    if (t.isPropertyAssignment(node) && (t.isIdentifier(node.name) || t.isStringLiteralLike(node.name)) && (node.name.text === 'routes' || node.name.text === 'publicRoutes')) {
      if (isFn(node.initializer)) inRoutes(node.initializer);
      // The kernel's `routes: appRoutes`: checkKernel holds it to that one name, and its body is read below.
      else if (kernel && t.isIdentifier(node.initializer) && node.initializer.text === 'appRoutes') return;
      // A function the lock reads where it is written (same file, or imported from the app).
      else if (t.isIdentifier(node.initializer) && readElsewhere(node.initializer.text)) return;
      else if (t.isIdentifier(node.initializer) || t.isPropertyAccessExpression(node.initializer) || t.isCallExpression(node.initializer)) unreadable(node, node.name.text);
      return;
    }
    if (t.isMethodDeclaration(node) && t.isIdentifier(node.name) && (node.name.text === 'routes' || node.name.text === 'publicRoutes')) {
      inRoutes(node);
      return;
    }
    if (t.isShorthandPropertyAssignment(node) && (node.name.text === 'routes' || node.name.text === 'publicRoutes')) {
      unreadable(node, node.name.text);
      return;
    }
    // `x.routes(fn)` (a provider's KernelRegistry): mounted after appRoutes, never by the contract
    // test, so refused (0.2.8, SB·6): the app's routes go in appRoutes. The one call allowed is a
    // module's own `m.routes?.(router)` with the `router: Router` the enclosing function takes.
    if (t.isCallExpression(node) && (t.isPropertyAccessExpression(node.expression) || t.isPropertyAccessChain?.(node.expression)) && (node.expression as ts.PropertyAccessExpression).name.text === 'routes' && node.arguments.length === 1) {
      const arg = node.arguments[0];
      if (arg === undefined || !(t.isIdentifier(arg) && routerParams.has(arg.text))) report(finding('write_route_not_action', path, 'generator.finding.routes_outside_kernel', {}, lineOf(source, node)));
      return;
    }
    // Any function that takes `router: Router`.
    if ((t.isFunctionDeclaration(node) || t.isArrowFunction(node) || t.isFunctionExpression(node) || t.isMethodDeclaration(node)) && takesRouter(t, node, typeImports)) {
      inRoutes(node);
      return;
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}

/**
 * app/kernel.ts mounts `appRoutes` and exports it (0.2.7): the generated contract test mounts that
 * same function, so every route the kernel mounts is locked at run time too. Any other shape (an
 * inline `routes: (router) => …`, a second list) could mount routes the test never sees: refused.
 */
function checkKernel(judge: Judge): void {
  const { t, path, source, report } = judge;
  const imports = importsOf(t, source);
  let exported = false;
  let mounted = false;
  const isExported = (n: ts.Node): boolean => (t.canHaveModifiers(n) ? (t.getModifiers(n) ?? []).some((m) => m.kind === t.SyntaxKind.ExportKeyword) : false);
  for (const st of source.statements) {
    if (t.isFunctionDeclaration(st) && st.name?.text === 'appRoutes' && isExported(st)) exported = true;
    if (t.isVariableStatement(st) && isExported(st) && st.declarationList.declarations.some((d) => t.isIdentifier(d.name) && d.name.text === 'appRoutes')) exported = true;
  }
  const visit = (node: ts.Node): void => {
    if (t.isCallExpression(node) && t.isIdentifier(node.expression)) {
      const bound = imports.get(node.expression.text);
      if (bound !== undefined && bound.module === '@solobrand/http' && bound.imported === 'createKernel') {
        const opts = node.arguments[0];
        if (opts !== undefined && t.isObjectLiteralExpression(opts)) {
          for (const p of opts.properties) {
            if (p.name === undefined || !(t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) || p.name.text !== 'routes') continue;
            if (t.isPropertyAssignment(p) && t.isIdentifier(p.initializer) && p.initializer.text === 'appRoutes') mounted = true;
          }
        }
      }
    }
    t.forEachChild(node, visit);
  };
  visit(source);
  if (!exported || !mounted) report(finding('write_route_not_action', path, 'generator.finding.routes_not_mounted'));
  // Routes written in the kernel itself (inside appRoutes) are locked like any other.
  checkModuleRoutes(judge, true);
}

// ── src/worker.ts: its fetch only delegates (0.2.8, SB·6) ─────────────────────────

const WORKER_PATH = 'src/worker.ts';

type FnLike = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;

const unwrap = (t: Ts, e: ts.Expression): ts.Expression => {
  let x = e;
  while (t.isParenthesizedExpression(x) || t.isAsExpression(x) || t.isSatisfiesExpression(x) || t.isNonNullExpression(x)) x = x.expression;
  return x;
};

/** Parameter names of a function, in order (null when one is not a plain name). */
function paramNames(t: Ts, fn: FnLike): string[] | null {
  const out: string[] = [];
  for (const p of fn.parameters) {
    if (!t.isIdentifier(p.name)) return null;
    out.push(p.name.text);
  }
  return out;
}

/** The statements of a function body (an expression body is one `return`). */
function bodyOf(t: Ts, fn: FnLike): readonly ts.Statement[] | null {
  if (fn.body === undefined) return null;
  if (t.isBlock(fn.body)) return fn.body.statements;
  return [t.factory.createReturnStatement(fn.body as ts.Expression)];
}

/** The one returned expression of a body of exactly `return <e>;`, or null. */
function soleReturn(t: Ts, fn: FnLike): ts.Expression | null {
  const body = bodyOf(t, fn);
  if (body === null || body.length !== 1) return null;
  const st = body[0];
  return st !== undefined && t.isReturnStatement(st) && st.expression !== undefined ? unwrap(t, st.expression) : null;
}

/** `name(a, b, …)` with exactly these argument names (a prefix of `args` when `prefix`). */
function callsWith(t: Ts, e: ts.Expression, args: readonly string[], prefix = false): string | null {
  if (!t.isCallExpression(e) || !t.isIdentifier(e.expression)) return null;
  const got = e.arguments.map((a) => (t.isIdentifier(a) ? a.text : null));
  const want = prefix ? args.slice(0, 1) : args;
  if (prefix ? got[0] !== want[0] : got.length !== want.length || got.some((g, i) => g !== want[i])) return null;
  return e.expression.text;
}

/** `kernelFor(env).fetch(request, env, ctx)`: the worker's own params, in order. */
function isKernelDelegation(t: Ts, e: ts.Expression, params: readonly string[]): boolean {
  const x = unwrap(t, e);
  if (!t.isCallExpression(x) || !t.isPropertyAccessExpression(x.expression) || x.expression.name.text !== 'fetch') return false;
  if (callsWith(t, x, params) !== null) return false; // a bare call, not `.fetch`
  const args = x.arguments.map((a) => (t.isIdentifier(a) ? a.text : null));
  if (args.length !== params.length || args.some((a, i) => a !== params[i])) return false;
  const target = unwrap(t, x.expression.expression);
  return t.isCallExpression(target) && t.isIdentifier(target.expression) && target.arguments.length === 1 && t.isIdentifier(target.arguments[0] as ts.Expression) && (target.arguments[0] as ts.Identifier).text === params[1];
}

/** `if (<r>.method !== 'GET' && <r>.method !== 'HEAD') return null;` (either order), nothing else. */
function isMethodExit(t: Ts, st: ts.Statement | undefined, request: string): boolean {
  if (st === undefined || !t.isIfStatement(st) || st.elseStatement !== undefined) return false;
  const then = t.isBlock(st.thenStatement) ? (st.thenStatement.statements.length === 1 ? st.thenStatement.statements[0] : undefined) : st.thenStatement;
  if (then === undefined || !t.isReturnStatement(then) || then.expression === undefined || then.expression.kind !== t.SyntaxKind.NullKeyword) return false;
  const cond = unwrap(t, st.expression);
  if (!t.isBinaryExpression(cond) || cond.operatorToken.kind !== t.SyntaxKind.AmpersandAmpersandToken) return false;
  const verb = (e: ts.Expression): string | null => {
    const b = unwrap(t, e);
    if (!t.isBinaryExpression(b) || b.operatorToken.kind !== t.SyntaxKind.ExclamationEqualsEqualsToken) return null;
    const l = unwrap(t, b.left);
    if (!t.isPropertyAccessExpression(l) || l.name.text !== 'method' || !t.isIdentifier(l.expression) || l.expression.text !== request) return null;
    return t.isStringLiteral(b.right) ? b.right.text : null;
  };
  const verbs = [verb(cond.left), verb(cond.right)].sort();
  return verbs[0] === 'GET' && verbs[1] === 'HEAD';
}

/** The function `name` is in `source` (a declaration, or a `const name = (…) => …`), with its file. */
async function functionNamed(t: Ts, fs: FileSystem, root: string, path: string, source: ts.SourceFile, name: string, depth: number): Promise<{ fn: FnLike; path: string; source: ts.SourceFile } | null> {
  for (const st of source.statements) {
    if (t.isFunctionDeclaration(st) && st.name?.text === name) return { fn: st, path, source };
    // `const` only (SB·6): a `let` could be reassigned after this read.
    if (t.isVariableStatement(st) && (st.declarationList.flags & t.NodeFlags.Const) !== 0) {
      for (const d of st.declarationList.declarations) {
        if (t.isIdentifier(d.name) && d.name.text === name && d.initializer !== undefined && (t.isArrowFunction(d.initializer) || t.isFunctionExpression(d.initializer))) return { fn: d.initializer, path, source };
      }
    }
  }
  if (depth > 0) return null;
  // Imported from a module of the app (`../app/…/x.js`): read there, once.
  const bound = importsOf(t, source).get(name);
  if (bound === undefined) return null;
  const resolved = resolveImport(path, bound.module);
  if (resolved === null || !resolved.startsWith('app/')) return null;
  for (const candidate of [resolved.replace(/\.js$/, '.ts'), resolved.replace(/\.js$/, '.tsx'), resolved]) {
    const text = await fs.read(joinPath(root, candidate));
    if (text === null) continue;
    const other = t.createSourceFile(candidate, text, t.ScriptTarget.Latest, true, scriptKind(t, candidate));
    return functionNamed(t, fs, root, candidate, other, bound.imported, depth + 1);
  }
  return null;
}

/**
 * src/worker.ts answers through the kernel (0.2.8, SB·6): its `fetch` is `return kernelFor(env).fetch(request, env, ctx);`,
 * or `return (await page(request, env, ctx)) ?? kernelFor(env).fetch(request, env, ctx);` where `page` is a
 * function of the app whose FIRST statement is `if (request.method !== 'GET' && request.method !== 'HEAD') return null;`
 * (or that is exactly `return other(request, …)` with such an `other`). Anything else could answer a
 * write before the kernel, with no lock: refused, by its shape.
 */
async function checkWorker(t: Ts, fs: FileSystem, root: string, report: (f: CheckFinding) => void): Promise<void> {
  const text = await fs.read(joinPath(root, WORKER_PATH));
  const refuse = (line?: number): void => report(finding('write_route_not_action', WORKER_PATH, 'generator.finding.worker_not_delegating', {}, line));
  // What runs is wrangler's `main` (SB·6): it must be this file, or none of this is what answers.
  for (const config of ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']) {
    const raw = await fs.read(joinPath(root, config));
    if (raw === null) continue;
    // Every `main`, the top one and each environment's (`env.<x>.main`, `[env.x] main`): one that is
    // not src/worker.ts, or a file this cannot read, fails.
    const mains: unknown[] = [];
    if (config.endsWith('.toml')) {
      for (const m of raw.matchAll(/^\s*main\s*=\s*(.*)$/gm)) mains.push(/^["']([^"']+)["']\s*(?:#.*)?$/.exec((m[1] ?? '').trim())?.[1] ?? null);
    } else {
      const parsed = t.parseConfigFileTextToJson(config, raw);
      const cfg = parsed.error === undefined && typeof parsed.config === 'object' && parsed.config !== null ? (parsed.config as { main?: unknown; env?: unknown }) : null;
      if (cfg === null) mains.push(null);
      else {
        if ('main' in cfg) mains.push(cfg.main);
        if (typeof cfg.env === 'object' && cfg.env !== null) for (const e of Object.values(cfg.env as Record<string, unknown>)) if (typeof e === 'object' && e !== null && 'main' in e) mains.push((e as { main?: unknown }).main);
      }
    }
    if (mains.some((main) => typeof main !== 'string' || main.replace(/^\.\//, '') !== WORKER_PATH)) {
      report(finding('write_route_not_action', config, 'generator.finding.worker_not_delegating'));
    }
  }
  if (text === null) return refuse();
  const source = t.createSourceFile(WORKER_PATH, text, t.ScriptTarget.Latest, true, t.ScriptKind.TS);
  let handler: ts.ObjectLiteralExpression | null = null;
  for (const st of source.statements) if (t.isExportAssignment(st) && !st.isExportEquals) {
    const e = unwrap(t, st.expression);
    if (t.isObjectLiteralExpression(e)) handler = e;
  }
  if (handler === null) return refuse();
  let fetchFn: FnLike | null = null;
  for (const p of handler.properties) {
    const name = p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) ? p.name.text : null;
    if (name !== 'fetch') continue;
    if (t.isMethodDeclaration(p)) fetchFn = p;
    else if (t.isPropertyAssignment(p) && (t.isArrowFunction(p.initializer) || t.isFunctionExpression(p.initializer))) fetchFn = p.initializer;
    else return refuse(lineOf(source, p));
  }
  if (fetchFn === null) return refuse();
  const params = paramNames(t, fetchFn);
  const returned = soleReturn(t, fetchFn);
  if (params === null || params.length !== 3 || returned === null) return refuse(lineOf(source, fetchFn));
  if (isKernelDelegation(t, returned, params)) return;
  // `(await page(request, env, ctx)) ?? kernelFor(env).fetch(request, env, ctx)`
  if (!t.isBinaryExpression(returned) || returned.operatorToken.kind !== t.SyntaxKind.QuestionQuestionToken || !isKernelDelegation(t, returned.right, params)) return refuse(lineOf(source, fetchFn));
  const awaited = unwrap(t, returned.left);
  const call = t.isAwaitExpression(awaited) ? unwrap(t, awaited.expression) : null;
  const pageName = call === null ? null : callsWith(t, call, params);
  if (pageName === null) return refuse(lineOf(source, fetchFn));
  const page = await functionNamed(t, fs, root, WORKER_PATH, source, pageName, 0);
  if (page === null) return refuse(lineOf(source, fetchFn));
  const ok = async (found: { fn: FnLike; path: string; source: ts.SourceFile }, hops: number): Promise<boolean> => {
    const names = paramNames(t, found.fn);
    const body = bodyOf(t, found.fn);
    if (names === null || names.length === 0 || body === null) return false;
    const request = names[0] as string;
    if (isMethodExit(t, body[0], request)) return true;
    // One hop: `return other(request, …)` to such a function of the app.
    const sole = soleReturn(t, found.fn);
    const next = hops === 0 && sole !== null ? callsWith(t, sole, [request], true) : null;
    if (next === null) return false;
    const other = await functionNamed(t, fs, root, found.path, found.source, next, 0);
    return other !== null && ok(other, hops + 1);
  };
  if (!(await ok(page, 0))) refuse(lineOf(source, fetchFn));
}

// ── The app's bucket (0.2.9, SB·6) ─────────────────────────────────────────

/** The R2 bindings wrangler declares (`r2_buckets[].binding`); `FILES` when none can be read. */
async function bucketBindings(t: Ts, fs: FileSystem, root: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const config of ['wrangler.jsonc', 'wrangler.json']) {
    const raw = await fs.read(joinPath(root, config));
    if (raw === null) continue;
    const parsed = t.parseConfigFileTextToJson(config, raw);
    const buckets = parsed.error === undefined ? (parsed.config as { r2_buckets?: unknown })?.r2_buckets : undefined;
    if (Array.isArray(buckets)) for (const b of buckets) if (typeof (b as { binding?: unknown })?.binding === 'string') out.add((b as { binding: string }).binding);
  }
  const toml = await fs.read(joinPath(root, 'wrangler.toml'));
  if (toml !== null) for (const m of toml.matchAll(/^\s*binding\s*=\s*["']([A-Za-z0-9_]+)["']/gm)) out.add(m[1] as string);
  if (out.size === 0) out.add('FILES');
  return out;
}

/** `env`, or anything ending in `.env` (`ctx.app.env`, `this.env`). */
function isEnv(t: Ts, e: ts.Expression): boolean {
  const x = e;
  return (t.isIdentifier(x) && x.text === 'env') || (t.isPropertyAccessExpression(x) && x.name.text === 'env');
}

/** The string a `const NAME = '…'` of this file holds, or undefined. */
function constString(t: Ts, source: ts.SourceFile, name: string): string | undefined {
  for (const st of source.statements) {
    if (!t.isVariableStatement(st) || (st.declarationList.flags & t.NodeFlags.Const) === 0) continue;
    for (const d of st.declarationList.declarations) {
      if (t.isIdentifier(d.name) && d.name.text === name && d.initializer !== undefined && t.isStringLiteralLike(d.initializer)) return d.initializer.text;
    }
  }
  return undefined;
}

interface StorageJudge {
  readonly t: Ts;
  readonly path: string;
  readonly source: ts.SourceFile;
  readonly bindings: ReadonlySet<string>;
  readonly publicPrefixes: readonly string[] | undefined;
  readonly report: (f: CheckFinding) => void;
}

/**
 * The bucket, in the app's and its plugins' server code (0.2.9): `servePublic` needs app.json
 * `storage.public`; the bucket binding is never read from the environment (only the storage
 * provider does), and an environment read the check cannot name is refused like it; a file read
 * with `.get(…)` is never streamed raw (`new Response(object.body)`: `servePrivate` instead); and
 * `servePrivate` never serves a literal key under a public prefix.
 */
function checkStorage({ t, path, source, bindings, publicPrefixes, report }: StorageJudge): void {
  const imports = importsOf(t, source);
  const storageFn = (e: ts.Expression, name: string): boolean => {
    if (t.isIdentifier(e)) {
      const b = imports.get(e.text);
      return b !== undefined && b.module === '@solobrand/storage' && b.imported === name;
    }
    if (t.isPropertyAccessExpression(e) && t.isIdentifier(e.expression) && e.name.text === name) {
      const b = imports.get(e.expression.text);
      return b !== undefined && b.module === '@solobrand/storage' && b.imported === '*';
    }
    return false;
  };
  const exposed = (node: ts.Node, key: GeneratorMessageKey, params: Record<string, string> = {}): void => report(finding('storage_exposed', path, key, params, lineOf(source, node)));
  // Identifiers that hold `await <storage>.get(…)`.
  const fromGet = new Set<string>();
  // Where a Storage comes from (SB·6): `storageOf(…)`, `….make(storageToken)`, a parameter typed
  // `Storage` of @solobrand/storage, or a variable assigned from one of those; the name too.
  const types = importsOf(t, source, true);
  const storageVars = new Set<string>();
  const isStorageSource = (e: ts.Expression): boolean => {
    const x = unwrap(t, e);
    if (t.isIdentifier(x)) return storageVars.has(x.text);
    if (!t.isCallExpression(x)) return false;
    if (t.isIdentifier(x.expression) && x.expression.text === 'storageOf') return true;
    if (t.isPropertyAccessExpression(x.expression) && x.expression.name.text === 'make' && x.arguments.length === 1) {
      const arg = x.arguments[0] as ts.Expression;
      const b = t.isIdentifier(arg) ? imports.get(arg.text) : undefined;
      return b !== undefined && b.module === '@solobrand/storage' && b.imported === 'storageToken';
    }
    return false;
  };
  const typedStorage = (p: ts.ParameterDeclaration): boolean => {
    if (p.type === undefined || !t.isTypeReferenceNode(p.type) || !t.isIdentifier(p.type.typeName)) return false;
    const b = types.get(p.type.typeName.text);
    return b !== undefined && b.module === '@solobrand/storage' && b.imported === 'Storage';
  };
  const collect = (n: ts.Node): void => {
    if (t.isParameter(n) && t.isIdentifier(n.name) && typedStorage(n)) storageVars.add(n.name.text);
    if (t.isVariableDeclaration(n) && t.isIdentifier(n.name) && n.initializer !== undefined && isStorageSource(n.initializer)) storageVars.add(n.name.text);
    t.forEachChild(n, collect);
  };
  // Twice: a variable assigned from another one found in the first pass.
  collect(source);
  collect(source);
  const isStorageGet = (e: ts.Expression | undefined): boolean => {
    if (e === undefined) return false;
    let x = unwrap(t, e);
    if (t.isAwaitExpression(x)) x = unwrap(t, x.expression);
    if (!t.isCallExpression(x) || !t.isPropertyAccessExpression(x.expression) || x.expression.name.text !== 'get') return false;
    const target = x.expression.expression;
    return isStorageSource(target) || /storage|bucket|files/i.test(target.getText(source));
  };
  const visit = (node: ts.Node): void => {
    if (t.isCallExpression(node)) {
      if (storageFn(node.expression, 'servePublic') && publicPrefixes === undefined) exposed(node, 'generator.finding.storage_public_undeclared');
      if (storageFn(node.expression, 'servePrivate') && publicPrefixes !== undefined) {
        const key = node.arguments[2];
        const head = key === undefined ? null : t.isStringLiteralLike(key) ? key.text : t.isTemplateExpression(key) ? key.head.text : null;
        if (head !== null && publicPrefixes.some((p) => head.startsWith(p) || p.startsWith(head))) exposed(node, 'generator.finding.storage_private_under_public', { key: head });
      }
    }
    if (t.isVariableDeclaration(node) && t.isIdentifier(node.name) && isStorageGet(node.initializer)) fromGet.add(node.name.text);
    // The bucket binding read from the environment: only the storage provider does that.
    if (t.isPropertyAccessExpression(node) && isEnv(t, node.expression) && bindings.has(node.name.text)) exposed(node, 'generator.finding.storage_bucket_direct', { binding: node.name.text });
    if (t.isElementAccessExpression(node) && isEnv(t, node.expression)) {
      const arg = node.argumentExpression;
      let name: string | null | undefined;
      if (t.isStringLiteralLike(arg)) name = arg.text;
      else if (t.isIdentifier(arg)) {
        const bound = imports.get(arg.text);
        // A constant of a package (`OWNER_ACCESS_KEY_ENV`) is no bucket binding; a local const is read.
        name = bound !== undefined && !bound.module.startsWith('.') ? null : constString(t, source, arg.text);
      }
      if (name === undefined) exposed(node, 'generator.finding.storage_env_unreadable');
      else if (name !== null && bindings.has(name)) exposed(node, 'generator.finding.storage_bucket_direct', { binding: name });
    }
    if (t.isVariableDeclaration(node) && t.isObjectBindingPattern(node.name) && node.initializer !== undefined && isEnv(t, unwrap(t, node.initializer))) {
      for (const el of node.name.elements) {
        const prop = el.propertyName ?? el.name;
        if ((t.isIdentifier(prop) || t.isStringLiteralLike(prop)) && bindings.has(prop.text)) exposed(el, 'generator.finding.storage_bucket_direct', { binding: prop.text });
      }
    }
    // `new Response(object.body …)` of a `storage.get(…)`: raw, with whatever type it was stored as.
    if (t.isNewExpression(node) && t.isIdentifier(node.expression) && node.expression.text === 'Response') {
      const first = node.arguments?.[0];
      const body = first === undefined ? undefined : unwrap(t, first);
      if (body !== undefined && (t.isPropertyAccessExpression(body) || t.isPropertyAccessChain?.(body)) && (body as ts.PropertyAccessExpression).name.text === 'body') {
        const owner = unwrap(t, (body as ts.PropertyAccessExpression).expression);
        if ((t.isIdentifier(owner) && fromGet.has(owner.text)) || isStorageGet(owner)) exposed(node, 'generator.finding.storage_raw_response');
      }
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}

/** `return true;` as the whole body (or `=> true`). */
function alwaysTrue(t: Ts, body: ts.Node | undefined): boolean {
  if (body === undefined) return false;
  if (body.kind === t.SyntaxKind.TrueKeyword) return true;
  if (!t.isBlock(body) || body.statements.length !== 1) return false;
  const s = body.statements[0];
  return s !== undefined && t.isReturnStatement(s) && s.expression !== undefined && s.expression.kind === t.SyntaxKind.TrueKeyword;
}

/** Whether `node` reads the raw input: the `input` parameter or `ctx.body()`. */
function rawInput(t: Ts, node: ts.Node, inputName: string | null): boolean {
  if (inputName !== null && t.isIdentifier(node) && node.text === inputName) return true;
  if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'body') return true;
  return false;
}

function checkRequests({ t, path, source, models, report, all, publicRequests }: Judge): void {
  const visit = (node: ts.Node): void => {
    if (t.isClassDeclaration(node) && node.heritageClauses?.some((h) => h.types.some((ty) => ty.expression.getText(source) === 'FormRequest'))) {
      const cls = node.name?.text ?? '';
      const m = /^(Index|Show|Store|Update|Destroy)(.+)Request$/.exec(cls);
      const action = m === null ? null : (ACTIONS[m[1] ?? ''] ?? null);
      const model = m === null ? undefined : models.find((x) => x.name === m[2]);
      const isPublic = action !== null && model !== undefined && model.publicActions.includes(action as never);
      if (action !== null && model !== undefined) checkScoping(t, path, source, cls, action, model, node.members, report);
      for (const member of node.members) {
        if (!t.isMethodDeclaration(member) || member.name === undefined || !t.isIdentifier(member.name)) continue;
        const judged = model !== undefined ? !isPublic : all && !publicRequests.has(cls);
        // A model's non-public action must go through the gate: a record action of an owned model
        // through authorizeRecord (the policy sees the row, so the owner is checked), any other
        // through allows or authorizeRecord. `return ctx.user !== null` would let any member in.
        if (member.name.text === 'authorize' && model !== undefined && action !== null && !isPublic && member.body !== undefined && !alwaysTrue(t, member.body)) {
          const body = textOf(source, member.body);
          const record = model.owner !== null && ['show', 'update', 'destroy'].includes(action) && model.scopes[action as never] === undefined;
          const gated = record ? /\bauthorizeRecord\s*\(/.test(body) : /\b(?:allows|authorizeRecord)\s*\(/.test(body);
          if (!gated) report(finding('request_unauthorized', path, record ? 'generator.finding.record_ungated' : 'generator.finding.request_ungated', { request: cls, ability: action }, lineOf(source, member)));
        }
        if (member.name.text === 'authorize' && judged && alwaysTrue(t, member.body)) {
          report(finding('request_unauthorized', path, model !== undefined ? 'generator.finding.request_unauthorized' : 'generator.finding.request_not_public', { request: cls }, lineOf(source, member)));
        }
        if (member.name.text === 'handle' && member.body !== undefined) {
          const param = member.parameters[1];
          const inputName = param !== undefined && t.isIdentifier(param.name) ? param.name.text : null;
          const scan = (n: ts.Node): void => {
            if (t.isCallExpression(n) && t.isPropertyAccessExpression(n.expression) && (n.expression.name.text === 'insert' || n.expression.name.text === 'update')) {
              for (const arg of n.arguments) {
                const raw = rawInput(t, arg, inputName) || (t.isObjectLiteralExpression(arg) && arg.properties.some((p) => t.isSpreadAssignment(p) && rawInput(t, p.expression, inputName)));
                if (raw) report(finding('mass_assignment', path, 'generator.finding.mass_assignment', { request: cls }, lineOf(source, n)));
              }
            }
            t.forEachChild(n, scan);
          };
          scan(member.body);
        }
      }
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}

function checkModel({ t, path, source, models, report }: Judge): void {
  const visit = (node: ts.Node): void => {
    if (t.isClassDeclaration(node)) {
      const model = models.find((m) => m.name === node.name?.text);
      if (model !== undefined && model.owner !== null) {
        for (const member of node.members) {
          if (!t.isPropertyDeclaration(member) || !t.isIdentifier(member.name) || member.name.text !== 'fillable') continue;
          const init = member.initializer;
          if (init !== undefined && t.isArrayLiteralExpression(init) && init.elements.some((e) => t.isStringLiteralLike(e) && e.text === model.owner)) {
            report(finding('mass_assignment', path, 'generator.finding.fillable_owner', { model: model.name, column: model.owner }, lineOf(source, member)));
          }
        }
      }
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}


/** The text of `node` as written. */
const textOf = (source: ts.SourceFile, node: ts.Node): string => node.getText(source);

/** Whether an action of `model` is scoped to its owner: owned, not public, no other scope. */
const ownerScoped = (model: ModelInfo, action: string): boolean => model.owner !== null && !model.publicActions.includes(action as never) && model.scopes[action as never] === undefined;

function checkPolicy({ t, path, source, models, report }: Judge): void {
  const visit = (node: ts.Node): void => {
    if (t.isVariableDeclaration(node) && t.isIdentifier(node.name) && node.name.text.endsWith('Policy') && node.initializer !== undefined && t.isObjectLiteralExpression(node.initializer)) {
      const model = models.find((m) => `${m.name}Policy` === (node.name as ts.Identifier).text);
      if (model !== undefined && model.owner !== null) {
        for (const p of node.initializer.properties) {
          const name = p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) ? p.name.text : null;
          if (name === null || !['show', 'update', 'destroy'].includes(name) || !ownerScoped(model, name)) continue;
          const body = textOf(source, p);
          if (!/\bowns\s*\(/.test(body) && !new RegExp(`\\.${model.owner}\\b`).test(body)) {
            report(finding('policy_permissive', path, 'generator.finding.policy_permissive', { model: model.name, ability: name, column: model.owner }, lineOf(source, p)));
          }
        }
      }
    }
    t.forEachChild(node, visit);
  };
  visit(source);
}

/** Calls named `method` inside `body`. */
function callsNamed(t: Ts, body: ts.Node, method: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const scan = (n: ts.Node): void => {
    if (t.isCallExpression(n) && t.isPropertyAccessExpression(n.expression) && n.expression.name.text === method) out.push(n);
    t.forEachChild(n, scan);
  };
  scan(body);
  return out;
}

/** C5 and C6 on one FormRequest class of an app.json model. */
function checkScoping(t: Ts, path: string, source: ts.SourceFile, cls: string, action: string, model: ModelInfo, members: ts.NodeArray<ts.ClassElement>, report: (f: CheckFinding) => void): void {
  for (const member of members) {
    if (!t.isMethodDeclaration(member) || member.body === undefined || member.name === undefined || !t.isIdentifier(member.name)) continue;
    // C5: a key to an owned model must be checked with ownedBy(…).
    if (member.name.text === 'rules' && (action === 'store' || action === 'update')) {
      const scan = (n: ts.Node): void => {
        if (t.isObjectLiteralExpression(n)) {
          for (const p of n.properties) {
            if (!t.isPropertyAssignment(p) || p.name === undefined || !(t.isIdentifier(p.name) || t.isStringLiteralLike(p.name))) continue;
            const key = p.name.text;
            const rel = model.belongsTo.find((b) => b.foreignKey === key && b.relatedOwner !== null);
            if (rel !== undefined && !/\bownedBy\s*\(/.test(textOf(source, p.initializer))) report(finding('fk_unscoped', path, 'generator.finding.fk_unscoped', { request: cls, key, model: rel.model }, lineOf(source, p)));
          }
        }
        t.forEachChild(n, scan);
      };
      scan(member.body);
    }
    // C6: reads and writes of an owned model stay inside the owner's rows.
    if (member.name.text === 'handle' && ownerScoped(model, action)) {
      const owner = model.owner ?? '';
      const scopedBy = (call: ts.Node): boolean => new RegExp(`\\.ownedBy\\s*\\(\\s*['"]${owner}['"]`).test(textOf(source, call));
      const onModel = (call: ts.CallExpression): boolean => new RegExp(`\\b${model.name}\\s*\\.\\s*query\\b`).test(textOf(source, call.expression));
      if (action === 'index' && !callsNamed(t, member.body, 'ownedBy').some((c) => scopedBy(c))) {
        report(finding('query_unscoped', path, 'generator.finding.query_unscoped', { request: cls, column: owner }, lineOf(source, member)));
      }
      if (action === 'update' || action === 'destroy') {
        for (const c of [...callsNamed(t, member.body, 'update'), ...callsNamed(t, member.body, 'delete')]) {
          if (onModel(c) && !scopedBy(c)) report(finding('query_unscoped', path, 'generator.finding.query_unscoped', { request: cls, column: owner }, lineOf(source, c)));
        }
      }
      if (action === 'store') {
        for (const c of callsNamed(t, member.body, 'insert')) {
          const arg = c.arguments[0];
          const sets = arg !== undefined && t.isObjectLiteralExpression(arg) && arg.properties.some((p) => (t.isPropertyAssignment(p) || t.isShorthandPropertyAssignment(p)) && p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) && p.name.text === owner);
          if (onModel(c) && !sets) report(finding('query_unscoped', path, 'generator.finding.owner_unset', { request: cls, column: owner }, lineOf(source, c)));
        }
      }
    }
  }
}

const SECURITY_TEST = /^(?:a guest gets 401|another user gets 404 and never sees the row|.+ comes from the session, never from the input|.+ must be a .+ of the same user)$/;

/** The security test titles of a test file's text (`it('…'`). */
function securityTitles(text: string): string[] {
  return [...text.matchAll(/\bit\(\s*(['"`])((?:(?!\1).)+)\1/g)].map((m) => m[2] ?? '').filter((title) => SECURITY_TEST.test(title));
}

/**
 * Source the lock reads (0.2.8, SB·6): TypeScript and JavaScript alike, so a route in a `.js` or
 * `.mjs` file inside app/ is never unseen. Tests are not the app's code.
 */
const CODE = /\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/;
const GENERATED = /\.generated\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/;
function scriptKind(t: Ts, path: string): ts.ScriptKind {
  if (path.endsWith('.tsx')) return t.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return t.ScriptKind.JSX;
  if (/\.(?:js|mjs|cjs)$/.test(path)) return t.ScriptKind.JS;
  return t.ScriptKind.TS;
}

/** The app's kernel: it mounts `appRoutes`, the function the contract test mounts too (0.2.7). */
const KERNEL_PATH = 'app/kernel.ts';

/** Where an app that predates actions lists its write routes that are not actions yet (M8). It only shrinks. */
export const ACTIONS_BASELINE_PATH = ACTIONS_BASELINE;

/** The baseline's routes (`{ "version": 1, "routes": ["POST /api/x", …] }`); none when absent or malformed. */
export async function readActionsBaseline(fs: FileSystem, root: string): Promise<string[]> {
  const text = await fs.read(joinPath(root, ACTIONS_BASELINE_PATH));
  if (text === null) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== 1) return [];
    const routes = (parsed as { routes?: unknown }).routes;
    return Array.isArray(routes) ? routes.filter((r): r is string => typeof r === 'string') : [];
  } catch {
    return [];
  }
}

/** The semantic findings of app/routes, app/http/requests and app/models (P24-180). */
export async function checkSemantics(fs: FileSystem, root: string, spec: AppSpec, manifest: Manifest, options: { readonly strict?: boolean; readonly generated?: readonly GeneratedFile[]; readonly ignoreBaseline?: boolean } = {}): Promise<CheckFinding[]> {
  const strictAll = options.strict === true;
  const publicRoutes = new Set(spec.public?.routes ?? []);
  // The route of an action app.json declares public (`who.public`) is open on purpose (M6).
  for (const a of Object.values(spec.actions ?? {})) if (a.who.public === true && a.route !== undefined) publicRoutes.add(a.route);
  const publicRequests = new Set(spec.public?.requests ?? []);
  const baseline = options.ignoreBaseline === true ? [] : await readActionsBaseline(fs, root);
  const writesAllowed = new Set([...Object.keys(spec.actions_exempt ?? {}), ...baseline]);
  const writesSeen = new Set<string>();
  const t = await loadTypeScript();
  // Under --strict nothing passes unseen (SB·6b): without typescript the push check fails.
  if (t === null) return [{ ...finding('semantic_unchecked', 'app', 'generator.finding.semantic_unchecked'), ...(strictAll ? {} : { advisory: true as const }) }];
  const models = Object.entries(spec.models).map(([name, m]) => modelInfo(spec, name, m));
  const out: CheckFinding[] = [];
  const dirs: readonly [string, (j: Judge) => void][] = [
    ['app/routes', checkRoutes],
    ['app/http/requests', checkRequests],
    ['app/models', checkModel],
    ['app/policies', checkPolicy],
  ];
  for (const [dir, check] of dirs) {
    for (const path of (await listFiles(fs, root, dir)).filter((p) => CODE.test(p) && !TEST.test(p))) {
      const text = await fs.read(joinPath(root, path));
      if (text === null) continue;
      const strict = strictAll || manifest.files[path]?.kind === 'adopted';
      const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, scriptKind(t, path));
      check({ t, path, source, models, report: (f) => out.push(strict ? f : { ...f, advisory: true }), all: strict, publicRoutes, publicRequests, writesAllowed, writesSeen });
    }
  }
  // The rest of the app's server code and its kernel, under --strict only (0.2.7): the write lock alone.
  if (strictAll) {
    const kernelText = await fs.read(joinPath(root, KERNEL_PATH));
    const judge = (path: string, text: string): Judge => ({
      t, path, source: t.createSourceFile(path, text, t.ScriptTarget.Latest, true, scriptKind(t, path)),
      models, report: (f) => out.push(f), all: true, publicRoutes, publicRequests, writesAllowed, writesSeen,
    });
    if (kernelText === null) out.push(finding('write_route_not_action', KERNEL_PATH, 'generator.finding.routes_not_mounted'));
    else checkKernel(judge(KERNEL_PATH, kernelText));
    const code = new Map<string, string>();
    for (const path of (await listFiles(fs, root, 'app')).filter((p) => CODE.test(p) && !TEST.test(p) && !GENERATED.test(p))) {
      const text = await fs.read(joinPath(root, path));
      if (text !== null) code.set(path, text);
    }
    const locked = new Map<string, Set<string>>();
    for (const [path, text] of code) locked.set(path, lockedFunctionsOf(t, path, t.createSourceFile(path, text, t.ScriptTarget.Latest, true, scriptKind(t, path))));
    for (const [path, text] of code) if (!path.startsWith('app/routes/') && path !== KERNEL_PATH) checkModuleRoutes(judge(path, text), false, locked);
  }
  // The worker's fetch answers through the kernel (0.2.8), under --strict only.
  if (strictAll) await checkWorker(t, fs, root, (f) => out.push(f));
  // The bucket (0.2.9), under --strict only: the app's code and its plugins'.
  if (strictAll) {
    const bindings = await bucketBindings(t, fs, root);
    const files = [...(await listFiles(fs, root, 'app')), ...(await listFiles(fs, root, 'plugins')).filter((p) => /^plugins\/[^/]+\/app\//.test(p))];
    for (const path of files.filter((p) => CODE.test(p) && !TEST.test(p))) {
      const text = await fs.read(joinPath(root, path));
      if (text === null) continue;
      const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, scriptKind(t, path));
      checkStorage({ t, path, source, bindings, publicPrefixes: spec.storage?.public, report: (f) => out.push(f) });
    }
  }
  // Plugins' server code, under --strict only (the push check): the write lock alone. A plugin's own
  // `actions_exempt` opens it for that plugin's files and no other's, and is judged always (P24-323).
  const exemptions = await pluginExemptions(fs, root);
  for (const path of (await listFiles(fs, root, 'plugins')).filter((p) => /^plugins\/[^/]+\/app\//.test(p) && CODE.test(p) && !TEST.test(p))) {
    const own = exemptions.get(path.split('/')[1] ?? '');
    if (!strictAll && own === undefined) continue;
    const text = await fs.read(joinPath(root, path));
    if (text === null) continue;
    const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, scriptKind(t, path));
    const allowed = own === undefined ? writesAllowed : new Set([...writesAllowed, ...own.reasons.keys()]);
    checkPluginRoutes({ t, path, source, models, report: (f) => void (strictAll && out.push(f)), all: true, publicRoutes, publicRequests, writesAllowed: allowed, writesSeen }, own);
  }
  for (const [id, { reasons, seen }] of exemptions) {
    const path = `plugins/${id}/plugin.json`;
    for (const [route, reason] of reasons) {
      const wrong = seen.get(route);
      if (wrong === null) out.push({ ...finding('write_route_not_action', path, 'generator.finding.plugin_exempt', { id, route, reason }), advisory: true });
      else out.push(finding('write_route_not_action', path, `generator.finding.${wrong ?? 'plugin_exempt_stale'}`, { id, route }));
    }
  }
  // A visitor may spend the owner's credits through these (P24-331): always listed, with how much.
  for (const { id, actions, continues } of await publicCreditActions(fs, root)) {
    const path = `plugins/${id}/plugin.json`;
    for (const [action, spec] of actions) {
      const { daily, per_run } = spec.public_credits ?? { daily: 0, per_run: 0 };
      out.push({ ...finding('write_route_not_action', path, 'generator.finding.plugin_public_credits', { id, action, route: spec.route ?? '', services: (spec.services ?? []).join(', '), daily, per_run }), advisory: true });
    }
    for (const file of continues) out.push({ ...finding('write_route_not_action', file, 'generator.finding.plugin_public_credits_continues', { id }), advisory: true });
  }
  // An exemption for a route that is gone, or that is an action, would exempt in silence a new route
  // of that name (0.2.8, SB·6): refused.
  if (strictAll) {
    const actionRoutes = new Set([...(actionWrites.get(writesSeen) ?? []), ...Object.values(spec.actions ?? {}).flatMap((a) => (a.route === undefined ? [] : [a.route]))]);
    for (const route of Object.keys(spec.actions_exempt ?? {})) {
      if (actionRoutes.has(route)) out.push(finding('write_route_not_action', 'app.json', 'generator.finding.exempt_is_action', { route }));
      else if (!writesSeen.has(route)) out.push(finding('write_route_not_action', 'app.json', 'generator.finding.exempt_stale', { route }));
    }
  }
  // A baseline entry whose route is gone would reopen that route for a new handler: say so.
  if (strictAll) {
    for (const route of baseline) if (!writesSeen.has(route)) out.push({ ...finding('write_route_not_action', ACTIONS_BASELINE, 'generator.finding.baseline_stale', { route }), advisory: true });
  }
  // C7: an adopted test file keeps every security test the generator writes for it.
  for (const f of options.generated ?? []) {
    if (manifest.files[f.path]?.kind !== 'adopted') continue;
    const current = await fs.read(joinPath(root, f.path));
    if (current === null) continue;
    const have = new Set(securityTitles(current));
    const lost = securityTitles(f.contents).filter((title) => !have.has(title));
    if (lost.length > 0) out.push(finding('security_tests_missing', f.path, 'generator.finding.security_tests_missing', { tests: lost.join('; ') }));
  }
  return out;
}

/**
 * The baseline an app that predates actions starts from (M12, `sb upgrade`): every literal write
 * route that is not an action nor exempt. Routes the check cannot name (`dynamic`) cannot be
 * baselined: they are returned apart, to be fixed by hand.
 */
export async function actionsBaselineFor(fs: FileSystem, root: string, spec: AppSpec, manifest: Manifest): Promise<{ readonly routes: readonly string[]; readonly dynamic: readonly CheckFinding[] }> {
  const found = await checkSemantics(fs, root, spec, manifest, { strict: true, ignoreBaseline: true });
  const routes = new Set<string>();
  const dynamic: CheckFinding[] = [];
  for (const f of found) {
    if (f.kind !== 'write_route_not_action') continue;
    if (f.messageKey === 'generator.finding.write_route_not_action' && typeof f.params?.['route'] === 'string' && / \//.test(f.params['route'])) routes.add(f.params['route']);
    // The kernel's and the worker's shapes are no route: verify --strict holds them (`sb upgrade` 0.2.7 moves the kernel).
    else if (!['generator.finding.baseline_stale', 'generator.finding.plugin_exempt', 'generator.finding.plugin_public_credits', 'generator.finding.plugin_public_credits_continues', 'generator.finding.routes_not_mounted', 'generator.finding.worker_not_delegating'].includes(f.messageKey)) dynamic.push(f);
  }
  return { routes: [...routes].sort(), dynamic };
}
