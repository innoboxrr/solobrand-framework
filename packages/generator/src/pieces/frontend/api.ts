/** `web/src/modules/<module>/api.ts`: the record types and typed calls to `/api/<resource>`. */
import type { GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, key as prop, q, render, type Lines } from '../backend/code.js';
import type { UiField, UiModel } from './ui.js';

const typeOf = (f: UiField): string => (f.nullable ? `${f.tsType} | null` : f.tsType);

export const apiName = (m: UiModel): string => `${m.info.camel}Api`;
export const pathName = (m: UiModel): string => `${m.moduleId}Path`;
export const inputName = (m: UiModel): string => `${m.name}Input`;

export function apiFile(m: UiModel): GeneratedFile {
  const record: Lines = [
    `/** A ${m.name} as the API returns it (money in integer cents, datetimes in UTC ISO). */`,
    `export interface ${m.name} {`,
    '  readonly id: number;',
    m.info.owner === null ? null : `  readonly ${prop(m.info.owner)}: number;`,
    ...m.visible.map((f) => `  readonly ${prop(f.name)}: ${typeOf(f)};`),
    '  readonly created_at: string;',
    '  readonly updated_at: string;',
    '  // @hueco api.record',
    '  // @fin-hueco',
    '}',
  ];
  const input: Lines = [
    `/** What store and update accept: the fillable fields, never the owner column. Hidden fields are optional (left out on edit to keep them). */`,
    `export interface ${inputName(m)} {`,
    ...m.fields.map((f) => `  ${prop(f.name)}${f.nullable || f.hasDefault || f.hidden ? '?' : ''}: ${typeOf(f)};`),
    '  // @hueco api.input',
    '  // @fin-hueco',
    '}',
  ];
  const url = `${q(m.apiPath)}`;
  const row = `\`${m.apiPath}/\${id}\``;
  const methods: Lines = [
    m.has('index') ? `  list: (query: PageQuery = {}): Promise<Page<${m.name}>> => getPage<${m.name}>(${url}, query),` : null,
    m.has('show') ? `  show: (id: number): Promise<${m.name}> => api.get<${m.name}>(${row}),` : null,
    m.has('store') ? `  create: (input: ${inputName(m)}): Promise<${m.name}> => api.post<${m.name}>(${url}, input),` : null,
    m.has('update') ? `  update: (id: number, input: Partial<${inputName(m)}>): Promise<${m.name}> => api.patch<${m.name}>(${row}, input),` : null,
    m.has('destroy') ? `  destroy: (id: number): Promise<void> => api.delete(${row}),` : null,
    '  // @hueco api.methods',
    '  // @fin-hueco',
  ];
  const values = [...(['show', 'store', 'update', 'destroy'] as const).some((a) => m.has(a)) ? ['api'] : [], ...(m.has('index') ? ['getPage'] : [])];
  const types = m.has('index') ? ['Page', 'PageQuery'] : [];
  const lines: Lines = [
    GENERATED_HEADER,
    importLine('../support.js', values, types),
    '',
    `/** Where the module lives in the SPA. */`,
    `export const ${pathName(m)} = ${q(m.base)};`,
    '',
    ...record,
    '',
    ...input,
    '',
    `export const ${apiName(m)} = {`,
    ...methods,
    '};',
  ];
  return { path: `web/src/modules/${m.module}/api.ts`, contents: render(lines), kind: 'generated', generator: 'react' };
}
