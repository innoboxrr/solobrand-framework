import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, importLine, key, list, q, render, type Lines } from './code.js';
import { castOf, tsTypeOf } from './fields.js';
import type { ModelInfo } from './info.js';

export function attrsType(m: ModelInfo): Lines {
  const props: string[] = ['readonly id: number;'];
  if (m.owner !== null) props.push(`readonly ${key(m.owner)}: number;`);
  for (const b of m.belongsTo) if (b.foreignKey !== m.owner) props.push(`readonly ${key(b.foreignKey)}: number;`);
  for (const f of m.fields) props.push(`readonly ${key(f.name)}: ${tsTypeOf(f)};`);
  props.push('readonly created_at: Date;', 'readonly updated_at: Date;');
  if (m.softDeletes) props.push('readonly deleted_at: Date | null;');
  return [`export type ${m.name}Attrs = {`, ...props.map((p) => `  ${p}`), '};'];
}

export function modelFile(_app: AppSpec, m: ModelInfo): GeneratedFile {
  const casts: string[] = [];
  if (m.owner !== null) casts.push(`${key(m.owner)}: 'integer'`);
  for (const b of m.belongsTo) if (b.foreignKey !== m.owner) casts.push(`${key(b.foreignKey)}: 'integer'`);
  for (const f of m.fields) {
    const c = castOf(f);
    if (c !== null) casts.push(`${key(f.name)}: ${q(c)}`);
  }

  const related = [...m.belongsTo.filter((b) => b.hasModel), ...m.hasMany].filter((r) => r.model !== m.name);
  const relatedModels = [...new Set(related.map((r) => r.model))].sort();
  const hasRelations = m.belongsTo.some((b) => b.hasModel) || m.hasMany.length > 0;

  const methods: Lines[] = [];
  for (const b of m.belongsTo) {
    if (!b.hasModel) continue;
    methods.push([
      '',
      `  /** belongs_to ${b.model} */`,
      `  ${b.name}(db: Database): QueryBuilder<${b.model}Attrs> {`,
      `    return ${b.model}.query<${b.model}Attrs>(db).where('id', this.attributes.${b.foreignKey});`,
      '  }',
    ]);
  }
  for (const h of m.hasMany) {
    methods.push([
      '',
      `  /** has_many ${h.model} */`,
      `  ${h.name}(db: Database): QueryBuilder<${h.model}Attrs> {`,
      `    return ${h.model}.query<${h.model}Attrs>(db).where(${q(h.foreignKey)}, this.attributes.id);`,
      '  }',
    ]);
  }

  const lines: Lines = [
    GENERATED_HEADER,
    importLine('@solobrand/db', ['Model'], hasRelations ? ['Cast', 'Database', 'QueryBuilder'] : ['Cast']),
    ...relatedModels.map((r) => importLine(`./${r}.js`, [r], [`${r}Attrs`])),
    '',
    ...attrsType(m),
    '',
    `export class ${m.name} extends Model<${m.name}Attrs> {`,
    '  /** The gate subject name its policy is registered under. */',
    `  static readonly subject = ${q(m.name)};`,
    `  static override table = ${q(m.table)};`,
    `  static override fillable: readonly string[] = ${list(m.fillable)};`,
    `  static override hidden: readonly string[] = ${list(m.hidden)};`,
    casts.length === 0
      ? '  static override casts: Readonly<Record<string, Cast>> = {};'
      : `  static override casts: Readonly<Record<string, Cast>> = { ${casts.join(', ')} };`,
    m.softDeletes ? '  static override softDeletes = true;' : null,
    ...methods,
    '}',
  ];
  return { path: `app/models/${m.name}.ts`, contents: render(lines), kind: 'generated', generator: 'model' };
}
