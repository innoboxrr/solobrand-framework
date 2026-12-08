import { AppError } from '@solobrand/core';
import type { Blueprint, ColumnDefinition, ForeignDefinition, Primitive } from '../contracts.js';
import { ident, literal } from './sql.js';
import type { ColumnKind, ColumnSpec, IndexSpec, OnDelete } from './state.js';

interface MutableColumn {
  name: string;
  kind: ColumnKind;
  length?: number;
  nullable: boolean;
  hasDefault: boolean;
  default: Primitive;
  unique: boolean;
  index: boolean;
  constrained?: { table: string; column: string };
  onDelete: OnDelete | null;
}

/** `user_id` → `users`, `category_id` → `categories` (Laravel's guess). */
export function guessTable(column: string): string {
  const base = column.endsWith('_id') ? column.slice(0, -3) : column;
  if (/[^aeiou]y$/.test(base)) return `${base.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(base)) return `${base}es`;
  return `${base}s`;
}

/** Laravel naming: `bookings_user_id_index`, `bookings_email_unique`. */
export function indexName(table: string, columns: readonly string[], unique: boolean): string {
  return `${table}_${columns.join('_')}_${unique ? 'unique' : 'index'}`.toLowerCase().replace(/[-.]/g, '_');
}

class Column implements ForeignDefinition {
  constructor(private readonly c: MutableColumn) {}
  nullable(): ForeignDefinition {
    this.c.nullable = true;
    return this;
  }
  default(value: Primitive): ForeignDefinition {
    literal(value, this.c.name); // validate now, where the stack trace points at the migration
    this.c.hasDefault = true;
    this.c.default = value;
    return this;
  }
  unique(): ForeignDefinition {
    this.c.unique = true;
    return this;
  }
  index(): ForeignDefinition {
    this.c.index = true;
    return this;
  }
  constrained(table?: string, column = 'id'): ForeignDefinition {
    this.c.constrained = { table: table ?? guessTable(this.c.name), column };
    return this;
  }
  cascadeOnDelete(): ForeignDefinition {
    this.c.onDelete = 'cascade';
    return this;
  }
  nullOnDelete(): ForeignDefinition {
    this.c.onDelete = 'set null';
    return this;
  }
}

/**
 * Collects what a `Schema.create` / `Schema.table` callback declares. The
 * definitions are chainable and mutable until the callback returns; then the
 * schema calls `finish()` and renders.
 */
export class TableBlueprint implements Blueprint {
  private readonly cols: MutableColumn[] = [];
  private readonly idx: { columns: string[]; name?: string; unique: boolean }[] = [];
  private readonly drops: string[] = [];
  private readonly renames: { from: string; to: string }[] = [];

  constructor(readonly table: string) {
    ident(table);
  }

  private add(name: string, kind: ColumnKind, extra: Partial<MutableColumn> = {}): Column {
    ident(name);
    const c: MutableColumn = {
      name, kind, nullable: false, hasDefault: false, default: null, unique: false, index: false, onDelete: null, ...extra,
    };
    this.cols.push(c);
    return new Column(c);
  }

  id(name = 'id'): ColumnDefinition { return this.add(name, 'id'); }
  string(name: string, length = 255): ColumnDefinition {
    if (!Number.isInteger(length) || length <= 0) {
      throw new AppError('invalid_state', 'db.schema.invalid_length', { params: { column: name } });
    }
    return this.add(name, 'string', { length });
  }
  text(name: string): ColumnDefinition { return this.add(name, 'text'); }
  integer(name: string): ColumnDefinition { return this.add(name, 'integer'); }
  bigInteger(name: string): ColumnDefinition { return this.add(name, 'bigInteger'); }
  boolean(name: string): ColumnDefinition { return this.add(name, 'boolean'); }
  datetime(name: string): ColumnDefinition { return this.add(name, 'datetime'); }
  date(name: string): ColumnDefinition { return this.add(name, 'date'); }
  json(name: string): ColumnDefinition { return this.add(name, 'json'); }
  money(name: string): ColumnDefinition { return this.add(name, 'money'); }
  foreignId(name: string): ForeignDefinition { return this.add(name, 'foreignId'); }

  timestamps(): void {
    this.add('created_at', 'datetime', { nullable: true });
    this.add('updated_at', 'datetime', { nullable: true });
  }
  softDeletes(): void {
    this.add('deleted_at', 'datetime', { nullable: true });
  }
  unique(columns: readonly string[], name?: string): void {
    this.idx.push({ columns: [...columns], unique: true, ...(name === undefined ? {} : { name }) });
  }
  index(columns: readonly string[], name?: string): void {
    this.idx.push({ columns: [...columns], unique: false, ...(name === undefined ? {} : { name }) });
  }
  dropColumn(name: string): void {
    ident(name);
    this.drops.push(name);
  }
  renameColumn(from: string, to: string): void {
    ident(from);
    ident(to);
    this.renames.push({ from, to });
  }

  /** The frozen result of the callback. */
  finish(): { columns: ColumnSpec[]; indexes: IndexSpec[]; drops: string[]; renames: { from: string; to: string }[] } {
    const columns: ColumnSpec[] = [];
    const indexes: IndexSpec[] = [];
    for (const c of this.cols) {
      if (c.onDelete && !c.constrained) {
        throw new AppError('invalid_state', 'db.schema.on_delete_needs_constrained', { params: { column: c.name } });
      }
      if (c.onDelete === 'set null' && !c.nullable) {
        throw new AppError('invalid_state', 'db.schema.null_on_delete_needs_nullable', { params: { column: c.name } });
      }
      if (c.constrained) {
        ident(c.constrained.table);
        ident(c.constrained.column);
      }
      columns.push({
        name: c.name,
        kind: c.kind,
        nullable: c.kind === 'id' ? false : c.nullable,
        ...(c.length === undefined ? {} : { length: c.length }),
        ...(c.hasDefault ? { default: c.default } : {}),
        ...(c.constrained ? { references: { ...c.constrained, onDelete: c.onDelete } } : {}),
      });
      if (c.unique) indexes.push({ name: indexName(this.table, [c.name], true), columns: [c.name], unique: true });
      if (c.index) indexes.push({ name: indexName(this.table, [c.name], false), columns: [c.name], unique: false });
    }
    for (const i of this.idx) {
      if (i.columns.length === 0) throw new AppError('invalid_state', 'db.schema.empty_index', { params: { table: this.table } });
      i.columns.forEach(ident);
      const name = i.name ?? indexName(this.table, i.columns, i.unique);
      ident(name);
      indexes.push({ name, columns: i.columns, unique: i.unique });
    }
    return { columns, indexes, drops: [...this.drops], renames: this.renames.map((r) => ({ ...r })) };
  }
}

/** One column as it appears inside CREATE TABLE / ADD COLUMN. */
export function columnSql(c: ColumnSpec): string {
  const q = ident(c.name);
  if (c.kind === 'id') return `${q} INTEGER PRIMARY KEY AUTOINCREMENT`;
  const parts: string[] = [q];
  const checks: string[] = [];
  switch (c.kind) {
    case 'string':
      parts.push('TEXT');
      checks.push(`length(${q}) <= ${c.length ?? 255}`);
      break;
    case 'text':
    case 'datetime':
    case 'date':
      parts.push('TEXT');
      break;
    case 'json':
      parts.push('TEXT');
      checks.push(`json_valid(${q})`);
      break;
    case 'boolean':
      parts.push('INTEGER');
      checks.push(`${q} IN (0, 1)`);
      break;
    case 'integer':
    case 'bigInteger':
    case 'foreignId':
    case 'money':
      // INTEGER affinity still stores 12.5 or 'abc' as-is; the CHECK makes the column really integral.
      parts.push('INTEGER');
      checks.push(`typeof(${q}) IN ('integer', 'null')`);
      break;
  }
  if (!c.nullable) parts.push('NOT NULL');
  if (c.default !== undefined) parts.push(`DEFAULT ${literal(c.default, c.name)}`);
  for (const check of checks) parts.push(`CHECK (${check})`);
  if (c.references) {
    parts.push(`REFERENCES ${ident(c.references.table)} (${ident(c.references.column)})`);
    if (c.references.onDelete === 'cascade') parts.push('ON DELETE CASCADE');
    if (c.references.onDelete === 'set null') parts.push('ON DELETE SET NULL');
  }
  return parts.join(' ');
}

export function indexSql(table: string, i: IndexSpec): string {
  return `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${ident(i.name)} ON ${ident(table)} (${i.columns.map(ident).join(', ')})`;
}
