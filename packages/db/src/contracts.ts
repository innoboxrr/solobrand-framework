/**
 * @solobrand/db — public contracts (FROZEN by F0).
 *
 * Over Cloudflare D1 (SQLite). Every query is parameterized: there is no API
 * that concatenates a value into SQL. Money is an integer in minor units.
 */
import type { Token } from '@solobrand/core';

export type Primitive = string | number | boolean | null;
export type Row = Readonly<Record<string, unknown>>;

/** The thin layer over a D1 binding. */
export interface Database {
  select<T extends Row = Row>(sql: string, params?: readonly Primitive[]): Promise<T[]>;
  first<T extends Row = Row>(sql: string, params?: readonly Primitive[]): Promise<T | null>;
  /** Returns changes + last row id. */
  execute(sql: string, params?: readonly Primitive[]): Promise<{ changes: number; lastRowId: number | null }>;
  /** D1 batch: all or nothing. This is the transaction primitive on D1. */
  batch(statements: readonly { sql: string; params?: readonly Primitive[] }[]): Promise<void>;
  table<T extends Row = Row>(name: string): QueryBuilder<T>;
}

export type Operator = '=' | '!=' | '<' | '<=' | '>' | '>=' | 'like' | 'in' | 'not in' | 'is' | 'is not';

export interface Page<T> {
  readonly data: readonly T[];
  readonly meta: { readonly page: number; readonly perPage: number; readonly total: number; readonly lastPage: number };
}

export interface QueryBuilder<T extends Row> {
  select(...columns: string[]): QueryBuilder<T>;
  where(column: string, value: Primitive): QueryBuilder<T>;
  where(column: string, operator: Operator, value: Primitive | readonly Primitive[]): QueryBuilder<T>;
  /** A parenthesised group: `where(q => q.where('a', 1).orWhere('b', '=', 2))`. */
  where(group: (query: QueryBuilder<T>) => void): QueryBuilder<T>;
  /**
   * ORs with the condition RIGHT BEFORE it, never with everything before it (SEC-004):
   * `where(A).where(B).orWhere(C)` is `A AND (B OR C)` — unlike Laravel's `(A AND B) OR C`.
   */
  orWhere(column: string, operator: Operator, value: Primitive | readonly Primitive[]): QueryBuilder<T>;
  orWhere(group: (query: QueryBuilder<T>) => void): QueryBuilder<T>;
  /**
   * Owner scope (`user_id = ctx.user.id`): ANDed outside every user condition; no `orWhere`, group or
   * `withTrashed()` lifts it, and reads, counts, pages, updates and deletes all carry it. Null is refused.
   */
  ownedBy(column: string, value: Primitive): QueryBuilder<T>;
  /** Keep a model's `hidden` columns in the rows read (internal code only; SEC-005). No-op on `db.table()`. */
  withHidden(): QueryBuilder<T>;
  whereNull(column: string): QueryBuilder<T>;
  whereNotNull(column: string): QueryBuilder<T>;
  orderBy(column: string, direction?: 'asc' | 'desc'): QueryBuilder<T>;
  limit(n: number): QueryBuilder<T>;
  offset(n: number): QueryBuilder<T>;
  get(): Promise<T[]>;
  first(): Promise<T | null>;
  /** Throws AppError('not_found'). */
  firstOrFail(): Promise<T>;
  count(): Promise<number>;
  paginate(page: number, perPage?: number): Promise<Page<T>>;
  insert(values: Partial<T>): Promise<number>;
  update(values: Partial<T>): Promise<number>;
  delete(): Promise<number>;
  /** The SQL and params this builder would run (for tests and audits). */
  toSql(): { sql: string; params: Primitive[] };
}

// ── Models ─────────────────────────────────────────────────────────────

export type Cast = 'integer' | 'boolean' | 'datetime' | 'json' | 'money' | 'string';

/**
 * A model is a class with static metadata, Laravel style:
 *
 *   class Booking extends Model<BookingAttrs> {
 *     static override table = 'bookings';
 *     static override casts = { date: 'datetime', total_cents: 'money' } as const;
 *     static override fillable = ['customer', 'date', 'party_size', 'total_cents'];
 *   }
 *   await Booking.query(db).where('user_id', user.id).paginate(1);
 */
export interface ModelStatics {
  readonly table: string;
  readonly primaryKey: string;
  /** Mass assignment allowlist: anything else is dropped, never written. */
  readonly fillable: readonly string[];
  /** Never serialized (password_hash, tokens). */
  readonly hidden: readonly string[];
  readonly casts: Readonly<Record<string, Cast>>;
  readonly timestamps: boolean;
  readonly softDeletes: boolean;
}

// ── Migrations ─────────────────────────────────────────────────────────

export interface Migration {
  /** `2026_11_27_000001_create_bookings`: the file name, ordered. */
  readonly name: string;
  up(schema: Schema): void;
  down(schema: Schema): void;
}

export interface Schema {
  create(table: string, build: (t: Blueprint) => void): void;
  table(table: string, build: (t: Blueprint) => void): void;
  drop(table: string): void;
  dropIfExists(table: string): void;
  rename(from: string, to: string): void;
  /**
   * One raw SQL statement, run in order with the rest of the migration's batch (a trailing `;`
   * is dropped). For what the Blueprint cannot say: `CREATE TABLE IF NOT EXISTS`, a trigger,
   * a data fix. The schema state does not learn from it, so a later `table()` on a table
   * created here can only ALTER, never rebuild.
   */
  raw(sql: string): void;
  /** The SQL statements collected so far (what the migrator sends in one batch). */
  toSql(): string[];
}

export interface ColumnDefinition {
  nullable(): ColumnDefinition;
  default(value: Primitive): ColumnDefinition;
  unique(): ColumnDefinition;
  index(): ColumnDefinition;
}

export interface ForeignDefinition extends ColumnDefinition {
  nullable(): ForeignDefinition;
  default(value: Primitive): ForeignDefinition;
  unique(): ForeignDefinition;
  index(): ForeignDefinition;
  constrained(table?: string, column?: string): ForeignDefinition;
  cascadeOnDelete(): ForeignDefinition;
  nullOnDelete(): ForeignDefinition;
}

export interface Blueprint {
  id(name?: string): ColumnDefinition;
  string(name: string, length?: number): ColumnDefinition;
  text(name: string): ColumnDefinition;
  integer(name: string): ColumnDefinition;
  bigInteger(name: string): ColumnDefinition;
  boolean(name: string): ColumnDefinition;
  datetime(name: string): ColumnDefinition;
  date(name: string): ColumnDefinition;
  json(name: string): ColumnDefinition;
  /** Integer minor units (cents). There is no float/decimal money column. */
  money(name: string): ColumnDefinition;
  foreignId(name: string): ForeignDefinition;
  timestamps(): void;
  softDeletes(): void;
  unique(columns: readonly string[], name?: string): void;
  index(columns: readonly string[], name?: string): void;
  dropColumn(name: string): void;
  /**
   * `ALTER TABLE … RENAME COLUMN` (P24-135): the schema state follows it — the column keeps its
   * type, nullability, default and references; indexes and other tables' REFERENCES point at the
   * new name, as SQLite rewrites them. Only in `Schema.table()`; applied before adds and drops.
   */
  renameColumn(from: string, to: string): void;
}

export interface MigrationStatus {
  readonly name: string;
  readonly applied: boolean;
  readonly appliedAt: string | null;
}

export interface Migrator {
  status(): Promise<MigrationStatus[]>;
  /** Applies pending ones; each migration in ONE batch and recorded in `_migrations`. */
  migrate(): Promise<string[]>;
  rollback(steps?: number): Promise<string[]>;
  /** The SQL that `migrate()` would run, without running it (the deploy rehearses with this). */
  pending(): Promise<{ name: string; sql: string[] }[]>;
}

export interface DbTokens {
  readonly database: Token<Database>;
  readonly migrator: Token<Migrator>;
}
