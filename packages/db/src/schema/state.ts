import type { Primitive } from '../contracts.js';

export type ColumnKind =
  | 'id' | 'string' | 'text' | 'integer' | 'bigInteger' | 'boolean'
  | 'datetime' | 'date' | 'json' | 'money' | 'foreignId';

export type OnDelete = 'cascade' | 'set null';

export interface ColumnSpec {
  readonly name: string;
  readonly kind: ColumnKind;
  readonly length?: number;
  readonly nullable: boolean;
  /** `undefined` = no DEFAULT clause. */
  readonly default?: Primitive;
  readonly references?: { readonly table: string; readonly column: string; readonly onDelete: OnDelete | null };
}

export interface IndexSpec {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}

export interface TableState {
  readonly columns: readonly ColumnSpec[];
  readonly indexes: readonly IndexSpec[];
}

/**
 * What the schema builder knows about the database: every table created by a
 * migration. The migrator rebuilds it by replaying applied migrations, so a
 * `table()` alteration that SQLite cannot do with ALTER can rebuild the table.
 */
export class SchemaState {
  private readonly tables = new Map<string, TableState>();

  get(table: string): TableState | undefined {
    return this.tables.get(table);
  }

  set(table: string, state: TableState): void {
    this.tables.set(table, state);
  }

  delete(table: string): void {
    this.tables.delete(table);
  }

  names(): string[] {
    return [...this.tables.keys()];
  }

  /** Tables are immutable values, so a shallow copy of the map is a full copy. */
  clone(): SchemaState {
    const copy = new SchemaState();
    for (const [name, t] of this.tables) copy.set(name, t);
    return copy;
  }
}
