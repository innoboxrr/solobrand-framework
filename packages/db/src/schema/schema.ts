import { AppError } from '@solobrand/core';
import type { Blueprint, Schema } from '../contracts.js';
import { columnSql, indexSql, TableBlueprint } from './blueprint.js';
import { ident, literal } from './sql.js';
import { SchemaState, type ColumnSpec, type IndexSpec, type TableState } from './state.js';

/** Prefix of the scratch table of a rebuild. Reserved: never name a table like this. */
export const REBUILD_PREFIX = '__sb_rebuild_';

function reserved(table: string): void {
  if (table.startsWith(REBUILD_PREFIX)) {
    throw new AppError('invalid_state', 'db.schema.invalid_identifier', { params: { name: table } });
  }
}

function createTableSql(table: string, columns: readonly ColumnSpec[]): string {
  return `CREATE TABLE ${ident(table)} (\n  ${columns.map(columnSql).join(',\n  ')}\n)`;
}

function assertUniqueColumns(table: string, columns: readonly ColumnSpec[]): void {
  const seen = new Set<string>();
  for (const c of columns) {
    if (seen.has(c.name)) throw new AppError('invalid_state', 'db.schema.duplicate_column', { params: { table, column: c.name } });
    seen.add(c.name);
  }
}

/** SQLite's ADD COLUMN cannot add a PRIMARY KEY nor a NOT NULL column without a default. */
function addableWithAlter(c: ColumnSpec): boolean {
  if (c.kind === 'id') return false;
  if (!c.nullable && (c.default === undefined || c.default === null)) return false;
  // With foreign keys on, an added REFERENCES column must default to NULL.
  if (c.references && c.default !== undefined && c.default !== null) return false;
  return true;
}

/** SQLite's DROP COLUMN refuses PRIMARY KEY and FOREIGN KEY columns (indexes are dropped first). */
function droppableWithAlter(c: ColumnSpec | undefined): boolean {
  return c === undefined || (c.kind !== 'id' && c.references === undefined);
}

class SqliteSchema implements Schema {
  private readonly statements: string[] = [];
  private readonly rebuiltTables: string[] = [];

  /**
   * Tables this schema rebuilds, in order. The migrator checks each against the live database
   * before it runs the batch (AUD-02): a rebuild only keeps the columns the replayed state knows.
   */
  get rebuilds(): readonly string[] {
    return [...this.rebuiltTables];
  }

  constructor(readonly state: SchemaState) {}

  create(table: string, build: (t: Blueprint) => void): void {
    reserved(table);
    if (this.state.get(table)) throw new AppError('invalid_state', 'db.schema.table_exists', { params: { table } });
    const bp = new TableBlueprint(table);
    build(bp);
    const { columns, indexes, drops, renames } = bp.finish();
    if (drops.length > 0) throw new AppError('invalid_state', 'db.schema.drop_in_create', { params: { table } });
    if (renames.length > 0) throw new AppError('invalid_state', 'db.schema.rename_in_create', { params: { table } });
    assertUniqueColumns(table, columns);
    for (const i of indexes) this.assertColumnsExist(table, columns, i.columns);
    this.statements.push(createTableSql(table, columns), ...indexes.map((i) => indexSql(table, i)));
    this.state.set(table, { columns, indexes });
  }

  table(table: string, build: (t: Blueprint) => void): void {
    const bp = new TableBlueprint(table);
    build(bp);
    const { columns: added, indexes: addedIdx, drops, renames } = bp.finish();
    // Renames first, each its own ALTER (SQLite rewrites indexes and children's REFERENCES).
    for (const r of renames) this.statements.push(`ALTER TABLE ${ident(table)} RENAME COLUMN ${ident(r.from)} TO ${ident(r.to)}`);
    const known = this.renameInState(table, renames);

    if (!known) {
      // Not created by a migration we know of: do what ALTER can, refuse what needs a rebuild.
      if (added.some((c) => !addableWithAlter(c))) {
        throw new AppError('invalid_state', 'db.schema.rebuild_needs_state', { params: { table } });
      }
      for (const d of drops) this.statements.push(`ALTER TABLE ${ident(table)} DROP COLUMN ${ident(d)}`);
      for (const c of added) this.statements.push(`ALTER TABLE ${ident(table)} ADD COLUMN ${columnSql(c)}`);
      for (const i of addedIdx) this.statements.push(indexSql(table, i));
      return;
    }

    for (const d of drops) {
      if (!known.columns.some((c) => c.name === d)) {
        throw new AppError('invalid_state', 'db.schema.unknown_column', { params: { table, column: d } });
      }
    }
    const columns = [...known.columns.filter((c) => !drops.includes(c.name)), ...added];
    assertUniqueColumns(table, columns);
    const keptIdx = known.indexes.filter((i) => !i.columns.some((c) => drops.includes(c)));
    const droppedIdx = known.indexes.filter((i) => !keptIdx.includes(i));
    for (const i of addedIdx) this.assertColumnsExist(table, columns, i.columns);
    const indexes = [...keptIdx, ...addedIdx];
    const next: TableState = { columns, indexes };

    const rebuild =
      added.some((c) => !addableWithAlter(c)) || drops.some((d) => !droppableWithAlter(known.columns.find((c) => c.name === d)));

    if (rebuild) {
      if (!this.rebuiltTables.includes(table)) this.rebuiltTables.push(table);
      this.statements.push(...this.rebuildSql(table, known, next));
    } else {
      for (const i of droppedIdx) this.statements.push(`DROP INDEX ${ident(i.name)}`);
      for (const d of drops) this.statements.push(`ALTER TABLE ${ident(table)} DROP COLUMN ${ident(d)}`);
      for (const c of added) this.statements.push(`ALTER TABLE ${ident(table)} ADD COLUMN ${columnSql(c)}`);
      for (const i of addedIdx) this.statements.push(indexSql(table, i));
    }
    this.state.set(table, next);
  }

  /**
   * Table rebuild inside the migration's batch.
   *
   * D1 runs with `PRAGMA foreign_keys = ON` and a batch is a transaction, where
   * `foreign_keys = OFF` is a no-op; and with FKs on, renaming a table rewrites
   * its children's REFERENCES. So the textbook rebuild (create new, copy, drop
   * old, rename new) cannot keep children pointing at the table. This order can:
   *
   *   1. `defer_foreign_keys = ON` (the parent vanishes for a moment);
   *   2. copy the rows to a scratch table, DROP the table;
   *   3. CREATE it again under its real name and copy the rows back: inserting
   *      into the real name settles the deferred child checks;
   *   4. drop the scratch table, recreate the indexes.
   *
   * DROP TABLE runs an implicit DELETE that FIRES ON DELETE CASCADE / SET NULL
   * on the children: data loss. A rebuild of a table that such a child points
   * at is refused.
   */
  private rebuildSql(table: string, before: TableState, after: TableState): string[] {
    for (const child of this.state.names()) {
      if (child === table) continue;
      for (const c of this.state.get(child)?.columns ?? []) {
        if (c.references?.table === table && c.references.onDelete) {
          throw new AppError('invalid_state', 'db.schema.rebuild_would_cascade', {
            params: { table, child, action: c.references.onDelete.toUpperCase() },
          });
        }
      }
    }
    const scratch = `${REBUILD_PREFIX}${table}`;
    const common = after.columns.filter((c) => before.columns.some((b) => b.name === c.name)).map((c) => ident(c.name));
    const keep = common.length > 0 ? common.join(', ') : 'NULL AS "_"';
    // DROP TABLE also drops the table's sqlite_sequence row, so ids of deleted rows would be handed out
    // again (AUD-03). When the table is AUTOINCREMENT before and after, save the counter and restore
    // max(current, saved) in the same batch.
    const autoincrement = before.columns.some((c) => c.kind === 'id') && after.columns.some((c) => c.kind === 'id');
    const seqScratch = ident(`${REBUILD_PREFIX}seq_${table}`);
    const name = literal(table, 'name');
    const saveSeq = autoincrement ? [`CREATE TABLE ${seqScratch} AS SELECT "seq" FROM "sqlite_sequence" WHERE "name" = ${name}`] : [];
    const restoreSeq = autoincrement
      ? [
          `INSERT INTO "sqlite_sequence" ("name", "seq") SELECT ${name}, 0 WHERE NOT EXISTS (SELECT 1 FROM "sqlite_sequence" WHERE "name" = ${name})`,
          `UPDATE "sqlite_sequence" SET "seq" = MAX("seq", COALESCE((SELECT MAX("seq") FROM ${seqScratch}), 0)) WHERE "name" = ${name}`,
          `DROP TABLE ${seqScratch}`,
        ]
      : [];
    return [
      'PRAGMA defer_foreign_keys = ON',
      ...saveSeq,
      `CREATE TABLE ${ident(scratch)} AS SELECT ${keep} FROM ${ident(table)}`,
      `DROP TABLE ${ident(table)}`,
      createTableSql(table, after.columns),
      ...(common.length > 0
        ? [`INSERT INTO ${ident(table)} (${common.join(', ')}) SELECT ${common.join(', ')} FROM ${ident(scratch)}`]
        : []),
      ...restoreSeq,
      `DROP TABLE ${ident(scratch)}`,
      ...after.indexes.map((i: IndexSpec) => indexSql(table, i)),
    ];
  }

  /** The table's state after `renames` (and its children's references), or undefined when unknown. */
  private renameInState(table: string, renames: readonly { from: string; to: string }[]): TableState | undefined {
    let current = this.state.get(table);
    if (!current || renames.length === 0) return current;
    for (const { from, to } of renames) {
      const s: TableState = current as TableState;
      if (!s.columns.some((c) => c.name === from)) throw new AppError('invalid_state', 'db.schema.unknown_column', { params: { table, column: from } });
      if (s.columns.some((c) => c.name === to)) throw new AppError('invalid_state', 'db.schema.duplicate_column', { params: { table, column: to } });
      current = {
        columns: s.columns.map((c) => (c.name === from ? { ...c, name: to } : c)),
        indexes: s.indexes.map((i) => (i.columns.includes(from) ? { ...i, columns: i.columns.map((c) => (c === from ? to : c)) } : i)),
      };
      for (const name of this.state.names()) {
        const child = name === table ? current : this.state.get(name);
        if (!child || !child.columns.some((c) => c.references?.table === table && c.references.column === from)) continue;
        const next: TableState = {
          ...child,
          columns: child.columns.map((c) => (c.references?.table === table && c.references.column === from ? { ...c, references: { ...c.references, column: to } } : c)),
        };
        if (name === table) current = next;
        else this.state.set(name, next);
      }
    }
    this.state.set(table, current as TableState);
    return current;
  }

  drop(table: string): void {
    this.statements.push(`DROP TABLE ${ident(table)}`);
    this.state.delete(table);
  }

  dropIfExists(table: string): void {
    this.statements.push(`DROP TABLE IF EXISTS ${ident(table)}`);
    this.state.delete(table);
  }

  rename(from: string, to: string): void {
    reserved(to);
    if (this.state.get(to)) throw new AppError('invalid_state', 'db.schema.table_exists', { params: { table: to } });
    this.statements.push(`ALTER TABLE ${ident(from)} RENAME TO ${ident(to)}`);
    const t = this.state.get(from);
    if (t) {
      this.state.delete(from);
      this.state.set(to, t);
    }
    // SQLite rewrites REFERENCES clauses that point at the renamed table; mirror it.
    for (const name of this.state.names()) {
      const s = this.state.get(name);
      if (!s || !s.columns.some((c) => c.references?.table === from)) continue;
      this.state.set(name, {
        ...s,
        columns: s.columns.map((c) => (c.references?.table === from ? { ...c, references: { ...c.references, table: to } } : c)),
      });
    }
  }

  raw(sql: string): void {
    const statement = typeof sql === 'string' ? sql.trim().replace(/;\s*$/, '').trim() : '';
    if (statement === '') throw new AppError('invalid_state', 'db.schema.raw_empty');
    this.statements.push(statement);
  }

  toSql(): string[] {
    return [...this.statements];
  }

  private assertColumnsExist(table: string, columns: readonly ColumnSpec[], names: readonly string[]): void {
    for (const n of names) {
      if (!columns.some((c) => c.name === n)) {
        throw new AppError('invalid_state', 'db.schema.unknown_column', { params: { table, column: n } });
      }
    }
  }
}

/**
 * `Schema` generating SQLite / D1 DDL. Pass the `SchemaState` of the database
 * (the migrator does) so `table()` can rebuild tables when ALTER cannot;
 * the state is updated in place as statements are collected.
 */
export function createSchema(
  state: SchemaState = new SchemaState(),
): Schema & { readonly state: SchemaState; readonly rebuilds: readonly string[] } {
  return new SqliteSchema(state);
}
