import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, q, render, type Lines } from './code.js';
import { isPublic, type ModelInfo } from './info.js';
import { requestClass } from './requests.js';

/** Every generated resource lives under this prefix. */
export const API_PREFIX = '/api';

/**
 * `app/routes/<name>.ts`: the resource behind `auth` middleware; actions the
 * spec declares public go in a group without it.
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
    '',
    `export function ${m.camel}Routes(router: Router): void {`,
    ...group(pub, ''),
    ...group(priv, ", middleware: ['auth']"),
    '}',
  ];
  return { path: `app/routes/${m.kebab}.ts`, contents: render(lines), kind: 'generated', generator: 'routes' };
}
