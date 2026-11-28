/** `routes.tsx`: the module the app mounts under `/app/<module>`, every page behind RequireAuth. */
import type { GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, q, render, type Lines } from '../backend/code.js';
import { canEdit, createPage, editPage, formName } from './form.js';
import { listPage } from './list.js';
import { showPage } from './show.js';
import { key, type UiModel } from './ui.js';

export const moduleName = (m: UiModel): string => `${m.moduleId}Module`;

/** Routes relative to the module, in a stable order. */
export function moduleRoutes(m: UiModel): { path: string; page: string; file: string }[] {
  const out: { path: string; page: string; file: string }[] = [];
  if (m.has('index')) out.push({ path: '', page: listPage(m), file: listPage(m) });
  if (m.has('store')) out.push({ path: 'new', page: createPage(m), file: formName(m) });
  if (m.has('show')) out.push({ path: ':id', page: showPage(m), file: showPage(m) });
  if (canEdit(m)) out.push({ path: ':id/edit', page: editPage(m), file: formName(m) });
  return out;
}

export function routesFile(m: UiModel): GeneratedFile {
  const routes = moduleRoutes(m);
  const byFile = new Map<string, string[]>();
  for (const r of routes) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r.page]);
  const lines: Lines = [
    GENERATED_HEADER,
    "import { RequireAuth } from '@solobrand/react';",
    "import type { ComponentType } from 'react';",
    "import type { AppModule } from '../types.js';",
    ...[...byFile.keys()].sort().map((f) => importLine(`./${f}.js`, byFile.get(f) ?? [])),
    '',
    '/** Every page of the module requires a signed-in user (the layout route checks too). */',
    'function guarded(Page: ComponentType): ComponentType {',
    '  return function Guarded() {',
    '    return (',
    '      <RequireAuth>',
    '        <Page />',
    '      </RequireAuth>',
    '    );',
    '  };',
    '}',
    '',
    `export const ${moduleName(m)}: AppModule = {`,
    `  name: ${q(m.module)},`,
    `  label: ${q(key(m, 'title'))},`,
    '  routes: [',
    ...routes.map((r) => `    { path: ${q(r.path)}, component: guarded(${r.page}) },`),
    '    // @hueco routes.extra',
    '    // @fin-hueco',
    '  ],',
    m.has('index') ? null : '  hidden: true,',
    '};',
  ];
  return { path: `web/src/modules/${m.module}/routes.tsx`, contents: render(lines), kind: 'generated', generator: 'react' };
}
