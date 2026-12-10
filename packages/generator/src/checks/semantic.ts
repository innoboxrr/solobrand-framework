/**
 * Semantic security checks (P24-180): what a generated file guarantees by its skeleton, checked on
 * the code itself, so it still holds once the app adopts the file (ownership@1) or writes its own.
 *
 *  route_unauthenticated  a resource of an app.json model outside a group with the `auth` (or
 *                         `buyer`) middleware, for actions app.json does not declare public; and,
 *                         in an adopted routes file or under --strict, any hand route outside
 *                         `auth`/`buyer` that app.json `public.routes` does not list.
 *  request_unauthorized   a FormRequest whose `authorize` returns `true` outright: an app.json
 *                         model's non-public action always; under --strict, any request that
 *                         app.json `public.requests` does not list.
 *  mass_assignment        a FormRequest that writes its raw input (`input`, `ctx.body()`) without
 *                         `pick(…)`, or a model whose `fillable` lists its owner column.
 *
 * A finding is an error in an adopted file (the app took the framework's file and must keep what it
 * promised) and everywhere under `--strict` (SoloBrand's push check: what is open is declared in
 * app.json), and advisory in the app's own code otherwise. It reads TypeScript with `typescript`
 * (the app's, or the verifier's); without it, one advisory `semantic_unchecked`.
 */
import type ts from 'typescript';
import type { AppSpec, FileSystem, Manifest } from '../contracts.js';
import { joinPath, listFiles } from '../engine/fs.js';
import { modelInfo, type ModelInfo } from '../pieces/backend/info.js';
import { finding, type CheckFinding } from './support.js';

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
}

function propertyNames(t: Ts, node: ts.Expression | undefined): string[] {
  if (node === undefined || !t.isObjectLiteralExpression(node)) return [];
  return node.properties.flatMap((p) => (p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) ? [p.name.text] : []));
}

function checkRoutes({ t, path, source, models, report, all, publicRoutes }: Judge): void {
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
      for (const member of node.members) {
        if (!t.isMethodDeclaration(member) || member.name === undefined || !t.isIdentifier(member.name)) continue;
        const judged = model !== undefined ? !isPublic : all && !publicRequests.has(cls);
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

/** The semantic findings of app/routes, app/http/requests and app/models (P24-180). */
export async function checkSemantics(fs: FileSystem, root: string, spec: AppSpec, manifest: Manifest, options: { readonly strict?: boolean } = {}): Promise<CheckFinding[]> {
  const strictAll = options.strict === true;
  const publicRoutes = new Set(spec.public?.routes ?? []);
  const publicRequests = new Set(spec.public?.requests ?? []);
  const t = await loadTypeScript();
  if (t === null) return [{ ...finding('semantic_unchecked', 'app', 'generator.finding.semantic_unchecked'), advisory: true }];
  const models = Object.entries(spec.models).map(([name, m]) => modelInfo(spec, name, m));
  const out: CheckFinding[] = [];
  const dirs: readonly [string, (j: Judge) => void][] = [
    ['app/routes', checkRoutes],
    ['app/http/requests', checkRequests],
    ['app/models', checkModel],
  ];
  for (const [dir, check] of dirs) {
    for (const path of (await listFiles(fs, root, dir)).filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))) {
      const text = await fs.read(joinPath(root, path));
      if (text === null) continue;
      const strict = strictAll || manifest.files[path]?.kind === 'adopted';
      const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, path.endsWith('.tsx') ? t.ScriptKind.TSX : t.ScriptKind.TS);
      check({ t, path, source, models, report: (f) => out.push(strict ? f : { ...f, advisory: true }), all: strict, publicRoutes, publicRequests });
    }
  }
  return out;
}
