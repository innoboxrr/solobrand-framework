import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, q, render, type Lines } from './code.js';
import { isPublic, type ModelInfo } from './info.js';
import { requestClass } from './requests.js';

/** Every generated resource lives under this prefix. */
export const API_PREFIX = '/api';

/**
 * `app/routes/<name>.ts`: the resource behind `auth` middleware; actions the
 * spec declares public go in a group without it. An action with a token scope
 * (`scopes` in app.json) also runs `scope:<scope>` on its route: a key only
 * enters a route that names its scope (P26-22-F2, SB·6), and the policy checks it again.
 */
export function routesFile(_app: AppSpec, m: ModelInfo): GeneratedFile {
  const pub = m.actions.filter((a) => isPublic(m, a));
  const priv = m.actions.filter((a) => !isPublic(m, a));
  const group = (actions: typeof m.actions, middleware: string): Lines =>
    actions.length === 0
      ? []
      : [
          `  router.group({ prefix: ${q(API_PREFIX)}${middleware} }, (r) => {`,
          `    r.resource(${q(m.resource)}, { ${actions.map((a) => `${a}: ${requestClass(m, a)}`).join(', ')} });`,
          '  });',
        ];

  const lines: Lines = [
    GENERATED_HEADER,
    "import type { Router } from '@solobrand/http';",
    ...m.actions.map((a) => `import { ${requestClass(m, a)} } from ${q(`../http/requests/${m.kebab}/${requestClass(m, a)}.js`)};`),
    // What a key may not run by these routes is decided there, from each action's declaration.
    ...(priv.some((a) => a !== 'index' && a !== 'show' && m.scopes[a] !== undefined) ? ["import '../actions.generated.js';"] : []),
    '',
    `export function ${m.camel}Routes(router: Router): void {`,
    ...group(pub, ''),
    ...group(
      priv.filter((a) => m.scopes[a] === undefined),
      ", middleware: ['auth']",
    ),
    ...[...new Set(priv.flatMap((a) => (m.scopes[a] === undefined ? [] : [m.scopes[a] as string])))].flatMap((scope) =>
      group(
        priv.filter((a) => m.scopes[a] === scope),
        `, middleware: ['auth', ${q(`scope:${scope}`)}]`,
      ),
    ),
    '}',
  ];
  return { path: `app/routes/${m.kebab}.ts`, contents: render(lines), kind: 'generated', generator: 'routes' };
}
