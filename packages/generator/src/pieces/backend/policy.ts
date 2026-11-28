import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, q, render, type Lines } from './code.js';
import { isPublic, ROW_ACTIONS, type ModelInfo } from './info.js';

/**
 * `app/policies/<Name>Policy.ts`. Deny by default: an ability is listed only
 * when the spec grants it (public, owner, or a token scope).
 */
export function policyFile(_app: AppSpec, m: ModelInfo): GeneratedFile {
  let usesOwns = false;
  let usesScope = false;
  const entries: string[] = [];

  for (const action of m.actions) {
    const row = ROW_ACTIONS.includes(action);
    const scope = m.scopes[action];
    if (isPublic(m, action)) {
      entries.push(`${action}: () => true, // public`);
      continue;
    }
    const checks: string[] = [];
    if (scope !== undefined) {
      checks.push(`hasScope(user, ${q(scope)})`);
      usesScope = true;
    }
    if (m.owner !== null && row) {
      checks.push('owns(user, row)');
      usesOwns = true;
    }
    if (checks.length === 0 && m.owner === null) {
      entries.push(`// ${action}: not granted by app.json, so it is denied.`);
      continue;
    }
    const params = checks.length === 0 ? '()' : checks.some((c) => c.includes('row')) ? '(user, row)' : '(user)';
    const body = checks.length === 0 ? 'true' : checks.join(' && ');
    const note = checks.length === 0 && m.owner !== null ? ` // any signed-in user; rows are scoped to their ${m.owner}` : '';
    entries.push(`${action}: ${params} => ${body},${note}`);
  }

  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/auth', [], ['Policy']),
    usesOwns || usesScope ? "import type { Principal } from '@solobrand/http';" : null,
    `import type { ${m.name}Attrs } from ${q(`../models/${m.name}.js`)};`,
    '',
    '/** What the gate passes: the row for show/update/destroy, nothing but the subject for index/store. */',
    `export type ${m.name}Subject = Partial<${m.name}Attrs>;`,
    '',
    usesOwns ? `const owns = (user: Principal, row: ${m.name}Subject): boolean => row.${m.owner ?? ''} === user.id;` : null,
    usesScope ? "const hasScope = (user: Principal, scope: string): boolean => user.scopes === '*' || user.scopes.includes(scope);" : null,
    usesOwns || usesScope ? '' : null,
    '/** Deny by default: an ability not listed here is refused. */',
    `export const ${m.name}Policy: Policy<${m.name}Subject> = {`,
    ...entries.map((e) => `  ${e}`),
    '};',
  ];
  return { path: `app/policies/${m.name}Policy.ts`, contents: render(lines), kind: 'generated', generator: 'policy' };
}
