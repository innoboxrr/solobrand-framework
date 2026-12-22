/**
 * key_route_unscoped (verify, P26-22-F2, SB·6): since 0.2.14 a key only enters a route that asks for
 * `auth:token` or a `scope:<x>`. `auth:token` alone still takes EVERY key, whatever it was made for,
 * so a hand route that says it must name a scope too, on itself or on a group around it.
 */
import type ts from 'typescript';

type Ts = typeof ts;

const literals = (t: Ts, nodes: readonly ts.Node[]): string[] => nodes.flatMap((n) => (t.isStringLiteralLike(n) ? [n.text] : []));

/** The named middleware of the route registered by `node`: its own chain's and its groups' (in this file). */
function middlewareOf(t: Ts, node: ts.CallExpression): string[] {
  const out: string[] = [];
  // r.get(…).name('x').middleware('auth:token', 'scope:x')
  for (let n: ts.Node = node; t.isPropertyAccessExpression(n.parent) && t.isCallExpression(n.parent.parent); n = n.parent.parent) {
    if (n.parent.name.text === 'middleware') out.push(...literals(t, n.parent.parent.arguments));
  }
  for (let n: ts.Node | undefined = node.parent; n !== undefined; n = n.parent) {
    if (!t.isCallExpression(n) || !t.isPropertyAccessExpression(n.expression) || n.expression.name.text !== 'group') continue;
    const options = n.arguments[0];
    if (options === undefined || !t.isObjectLiteralExpression(options)) continue;
    for (const p of options.properties) if (t.isPropertyAssignment(p) && t.isIdentifier(p.name) && p.name.text === 'middleware' && t.isArrayLiteralExpression(p.initializer)) out.push(...literals(t, p.initializer.elements));
  }
  return out;
}

export function takesAnyKey(t: Ts, node: ts.CallExpression): boolean {
  const names = middlewareOf(t, node);
  return names.includes('auth:token') && !names.some((n) => n.startsWith('scope:'));
}
