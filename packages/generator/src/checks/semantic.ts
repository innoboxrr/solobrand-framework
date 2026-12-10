/**
 * Semantic security checks (P24-180): what a generated file guarantees by its skeleton, checked on
 * the code itself, so it still holds once the app adopts the file (ownership@1) or writes its own.
 *
 *  route_unauthenticated  a resource of an app.json model outside a group with the `auth`
 *                         middleware, for actions app.json does not declare public; in an adopted
 *                         routes file, also any route added outside `auth` (unless its line, or
 *                         the one above, says `// @public`). The app's own hand routes are its own.
 *  request_unauthorized   the FormRequest of an app.json model's non-public action whose
 *                         `authorize` returns `true` outright (the policy gate is skipped).
 *  mass_assignment        a FormRequest that writes its raw input (`input`, `ctx.body()`) without
 *                         `pick(…)`, or a model whose `fillable` lists its owner column.
 *
 * A finding is an error in an adopted file (the app took the framework's file and must keep what it
 * promised), and advisory anywhere else: generated files cannot have them, and an app's own code is
 * reported, not blocked. It reads TypeScript with the app's own `typescript`; without it, one
 * advisory `semantic_unchecked`.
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

/** Whether `node` sits inside `x.group({ middleware: [..., 'auth', ...] }, …)`. */
function insideAuth(t: Ts, node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (!t.isCallExpression(n) || !t.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'group') continue;
    const options = n.arguments[0];
    if (options === undefined || !t.isObjectLiteralExpression(options)) continue;
    for (const p of options.properties) {
      if (!t.isPropertyAssignment(p) || !t.isIdentifier(p.name) || p.name.text !== 'middleware' || !t.isArrayLiteralExpression(p.initializer)) continue;
      if (p.initializer.elements.some((e) => t.isStringLiteralLike(e) && (e.text === 'auth' || e.text.startsWith('auth:')))) return true;
    }
  }
  return false;
}

function markedPublic(source: ts.SourceFile, node: ts.Node): boolean {
  const text = source.getFullText();
  const start = text.lastIndexOf('\n', node.getStart(source)) + 1;
  const end = text.indexOf('\n', node.getStart(source));
  const line = text.slice(start, end === -1 ? undefined : end);
  const before = text.slice(text.lastIndexOf('\n', start - 2) + 1, start);
  return /\/\/\s*@public\b/.test(line) || /^\s*\/\/\s*@public\b/.test(before);
}

function propertyNames(t: Ts, node: ts.Expression | undefined): string[] {
  if (node === undefined || !t.isObjectLiteralExpression(node)) return [];
  return node.properties.flatMap((p) => (p.name !== undefined && (t.isIdentifier(p.name) || t.isStringLiteralLike(p.name)) ? [p.name.text] : []));
}

function checkRoutes(t: Ts, path: string, source: ts.SourceFile, models: readonly ModelInfo[], report: (f: CheckFinding) => void, adopted: boolean): void {
  const visit = (node: ts.Node): void => {
    if (t.isCallExpression(node) && t.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (method === 'resource' && !insideAuth(t, node)) {
        const name = node.arguments[0];
        const model = name !== undefined && t.isStringLiteralLike(name) ? models.find((m) => m.resource === name.text) : undefined;
        const open = propertyNames(t, node.arguments[1]).filter((a) => model === undefined || !model.publicActions.includes(a as never));
        if (open.length > 0 && !markedPublic(source, node)) report(finding('route_unauthenticated', path, 'generator.finding.route_unauthenticated', { route: name !== undefined && t.isStringLiteralLike(name) ? name.text : '?', actions: open.join(', ') }, lineOf(source, node)));
      } else if (adopted && VERBS.has(method) && node.arguments.length >= 2 && t.isStringLiteralLike(node.arguments[0] as ts.Expression) && !insideAuth(t, node) && !markedPublic(source, node)) {
        report(finding('route_unauthenticated', path, 'generator.finding.route_unauthenticated', { route: `${method.toUpperCase()} ${(node.arguments[0] as ts.StringLiteral).text}`, actions: method }, lineOf(source, node)));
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

function checkRequests(t: Ts, path: string, source: ts.SourceFile, models: readonly ModelInfo[], report: (f: CheckFinding) => void, _adopted: boolean): void {
  const visit = (node: ts.Node): void => {
    if (t.isClassDeclaration(node) && node.heritageClauses?.some((h) => h.types.some((ty) => ty.expression.getText(source) === 'FormRequest'))) {
      const cls = node.name?.text ?? '';
      const m = /^(Index|Show|Store|Update|Destroy)(.+)Request$/.exec(cls);
      const action = m === null ? null : (ACTIONS[m[1] ?? ''] ?? null);
      const model = m === null ? undefined : models.find((x) => x.name === m[2]);
      const isPublic = action !== null && model !== undefined && model.publicActions.includes(action as never);
      for (const member of node.members) {
        if (!t.isMethodDeclaration(member) || member.name === undefined || !t.isIdentifier(member.name)) continue;
        if (member.name.text === 'authorize' && model !== undefined && !isPublic && alwaysTrue(t, member.body)) {
          report(finding('request_unauthorized', path, 'generator.finding.request_unauthorized', { request: cls }, lineOf(source, member)));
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

function checkModel(t: Ts, path: string, source: ts.SourceFile, models: readonly ModelInfo[], report: (f: CheckFinding) => void, _adopted: boolean): void {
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
export async function checkSemantics(fs: FileSystem, root: string, spec: AppSpec, manifest: Manifest): Promise<CheckFinding[]> {
  const t = await loadTypeScript();
  if (t === null) return [{ ...finding('semantic_unchecked', 'app', 'generator.finding.semantic_unchecked'), advisory: true }];
  const models = Object.entries(spec.models).map(([name, m]) => modelInfo(spec, name, m));
  const out: CheckFinding[] = [];
  const dirs: readonly [string, typeof checkRoutes][] = [
    ['app/routes', checkRoutes],
    ['app/http/requests', checkRequests],
    ['app/models', checkModel],
  ];
  for (const [dir, check] of dirs) {
    for (const path of (await listFiles(fs, root, dir)).filter((p) => /\.tsx?$/.test(p) && !/\.test\.tsx?$/.test(p))) {
      const text = await fs.read(joinPath(root, path));
      if (text === null) continue;
      const strict = manifest.files[path]?.kind === 'adopted';
      const source = t.createSourceFile(path, text, t.ScriptTarget.Latest, true, path.endsWith('.tsx') ? t.ScriptKind.TSX : t.ScriptKind.TS);
      check(t, path, source, models, (f) => out.push(strict ? f : { ...f, advisory: true }), strict);
    }
  }
  return out;
}
