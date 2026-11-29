import type { AppSpec, GeneratedFile } from '../../contracts.js';
import { GENERATED_HEADER, lit, q, render, type Lines } from './code.js';
import { stringLength, type Field } from './fields.js';
import { migrationName, migrationOrder, type ModelInfo } from './info.js';

function column(f: Field): string {
  let c: string;
  switch (f.type) {
    case 'string':
    case 'email':
    case 'url':
    case 'phone':
    case 'enum': {
      const len = f.type === 'enum' ? null : stringLength(f);
      c = len === null || len === 255 ? `t.string(${q(f.name)})` : `t.string(${q(f.name)}, ${len})`;
      break;
    }
    case 'uuid':
      c = `t.string(${q(f.name)}, 36)`;
      break;
    case 'text':
      c = `t.text(${q(f.name)})`;
      break;
    case 'integer':
      c = `t.integer(${q(f.name)})`;
      break;
    case 'bigint':
      c = `t.bigInteger(${q(f.name)})`;
      break;
    case 'boolean':
      c = `t.boolean(${q(f.name)})`;
      break;
    case 'date':
      c = `t.date(${q(f.name)})`;
      break;
    case 'datetime':
      c = `t.datetime(${q(f.name)})`;
      break;
    case 'json':
      c = `t.json(${q(f.name)})`;
      break;
    case 'money':
      c = `t.money(${q(f.name)})`;
      break;
  }
  if (f.nullable) c += '.nullable()';
  if (f.default !== undefined) c += `.default(${lit(f.default)})`;
  if (f.unique) c += '.unique()';
  if (f.index) c += '.index()';
  return `${c};`;
}

export function migrationBody(m: ModelInfo, name: string): Lines {
  const cols: string[] = ['t.id();'];
  if (m.owner !== null) cols.push(`t.foreignId(${q(m.owner)}).constrained('users').cascadeOnDelete().index();`);
  for (const b of m.belongsTo) {
    if (b.foreignKey === m.owner) continue;
    cols.push(`t.foreignId(${q(b.foreignKey)}).constrained(${q(b.table)})${b.onDelete === 'cascade' ? '.cascadeOnDelete()' : ''}.index();`);
  }
  for (const f of m.fields) cols.push(column(f));
  cols.push('t.timestamps();');
  if (m.softDeletes) cols.push('t.softDeletes();');

  return [
    GENERATED_HEADER,
    "import type { Migration, Schema } from '@solobrand/db';",
    '',
    'const migration: Migration = {',
    `  name: ${q(name)},`,
    '  up(schema: Schema): void {',
    `    schema.create(${q(m.table)}, (t) => {`,
    ...cols.map((c) => `      ${c}`),
    '    });',
    '  },',
    '  down(schema: Schema): void {',
    `    schema.dropIfExists(${q(m.table)});`,
    '  },',
    '};',
    '',
    'export default migration;',
  ];
}

export function migrationFile(app: AppSpec, m: ModelInfo): GeneratedFile {
  const name = migrationName(app, m.name);
  return { path: `database/migrations/${name}.ts`, contents: render(migrationBody(m, name)), kind: 'generated', generator: 'migration' };
}

/** `database/migrations/index.ts`: every app migration, in order. */
export function migrationsIndex(app: AppSpec): GeneratedFile {
  const order = migrationOrder(app);
  const ids = order.map((m) => `create${m.name}`);
  const lines: Lines = [
    GENERATED_HEADER,
    "import type { Migration } from '@solobrand/db';",
    ...order.map((m, i) => `import ${ids[i] ?? ''} from ${q(`./${migrationName(app, m.name)}.js`)};`),
    '',
    '/** The app\'s own migrations, in order. The auth tables come from @solobrand/auth. */',
    ids.length === 0 ? 'export const migrations: readonly Migration[] = [];' : 'export const migrations: readonly Migration[] = [',
    ...(ids.length === 0 ? [] : [...ids.map((id) => `  ${id},`), '];']),
  ];
  return { path: 'database/migrations/index.ts', contents: render(lines), kind: 'generated', generator: 'migration' };
}
