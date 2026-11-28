import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, key, q, render, type Lines } from './code.js';
import type { ModelInfo } from './info.js';
import { factoryLiteral } from './samples.js';

export const factoryName = (m: ModelInfo): string => `${m.name}Factory`;

/** `database/factories/<Name>Factory.ts`. Foreign keys default to 0: pass the parent's id in `create(db, { … })`. */
export function factoryFile(_app: AppSpec, m: ModelInfo): GeneratedFile {
  const props: string[] = [];
  let usesSeq = false;
  if (m.owner !== null) props.push(`${key(m.owner)}: 0, // the owner: always pass it`);
  for (const b of m.belongsTo) if (b.foreignKey !== m.owner) props.push(`${key(b.foreignKey)}: 0, // a ${b.model}: always pass it`);
  for (const f of m.fields) {
    const v = f.nullable ? { code: 'null', usesSeq: false } : factoryLiteral(f);
    usesSeq ||= v.usesSeq;
    props.push(`${key(f.name)}: ${v.code},`);
  }
  props.push("created_at: new Date('2026-01-01T00:00:00.000Z'),", "updated_at: new Date('2026-01-01T00:00:00.000Z'),");
  if (m.softDeletes) props.push('deleted_at: null,');

  const lines: Lines = [
    GENERATED_HEADER,
    "import { defineFactory } from '@solobrand/testing';",
    `import type { ${m.name}Attrs } from ${q(`../../app/models/${m.name}.js`)};`,
    '',
    `export const ${factoryName(m)} = defineFactory<Omit<${m.name}Attrs, 'id'>>(${q(m.table)}, (${usesSeq ? 'seq' : ''}) => ({`,
    ...props.map((p) => `  ${p}`),
    '}));',
  ];
  return { path: `database/factories/${factoryName(m)}.ts`, contents: render(lines), kind: 'generated', generator: 'factory' };
}
