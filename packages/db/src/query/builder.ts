import { AppError } from '@solobrand/core';
import type { Database, Operator, Page, Primitive, QueryBuilder, Row } from '../contracts.js';
import { quoteIdentifier } from './identifiers.js';

const OPERATORS: ReadonlySet<string> = new Set<Operator>(['=', '!=', '<', '<=', '>', '>=', 'like', 'in', 'not in', 'is', 'is not']);

/** Default and maximum page size of `paginate()`. */
export const DEFAULT_PER_PAGE = 15;
export const MAX_PER_PAGE = 100;

export type TrashedMode = 'without' | 'with' | 'only';

export interface BuilderOptions<T extends Row> {
  /** Soft-delete column (`deleted_at`): the scope hides trashed rows unless `withTrashed()`/`onlyTrashed()`. */
  readonly softDeleteColumn?: string | null;
  /** Column touched with `now()` on every `update()` (`updated_at`). */
  readonly touchColumn?: string | null;
  /** Row → T on the way out (model casts). */
  readonly decode?: (row: Row) => T;
  /** Values → bindable primitives on the way in (model casts). Defaults to {@link encodeValue} per column. */
  readonly encode?: (values: Readonly<Record<string, unknown>>) => Record<string, Primitive>;
  readonly now?: () => Date;
  /** Columns removed from every row read (the model's `hidden`) unless `withHidden()`. */
  readonly hidden?: readonly string[];
  /** Eager loading (`with()`), provided by the model layer. A plain table builder has none. */
  readonly eager?: EagerLoader;
}

export interface EagerLoader {
  /** Whether the model declares a relation called `name` (the first segment of a dotted path). */
  has(name: string): boolean;
  /** Loads the relations into `rows` in place: one query per relation (per chunk of keys). */
  load(rows: Record<string, unknown>[], names: readonly string[]): Promise<void>;
}

interface Condition {
  readonly sql: string;
  readonly params: readonly Primitive[];
}

/** A `where(q => …)` group callback. */
export type WhereGroup<T extends Row> = (query: Builder<T>) => void;

/** A value without a cast: primitives as-is, booleans 1/0, Dates as UTC ISO; everything else is refused. */
/**
 * Escapes `%`, `_` and `\` so a user's text matches literally inside a LIKE pattern (AUD-09):
 * `where('title', 'like', `%${escapeLike(search)}%`)`. Every LIKE compiles with `ESCAPE '\'`.
 */
export function escapeLike(value: string): string {
  if (typeof value !== 'string') throw new AppError('internal', 'db.errors.invalid_value');
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The highest page `paginate()` serves for a page size, so the offset stays a safe integer (AUD-06). */
export function maxPage(perPage: number): number {
  return Math.floor(Number.MAX_SAFE_INTEGER / perPage);
}

export function encodeValue(value: unknown): Primitive {
  if (value === null || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new AppError('internal', 'db.errors.invalid_value');
    return value;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new AppError('internal', 'db.errors.invalid_value');
    return value.toISOString();
  }
  throw new AppError('internal', 'db.errors.unsupported_value');
}

function encodeAll(values: Readonly<Record<string, unknown>>): Record<string, Primitive> {
  const out: Record<string, Primitive> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) continue;
    out[k] = encodeValue(v);
  }
  return out;
}

function assertNonNegativeInteger(n: unknown): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new AppError('internal', 'db.errors.invalid_value');
  return n;
}

/**
 * The query builder. Every value is a bound parameter; every identifier is validated and quoted.
 * Mutable like Laravel's: each method returns the same builder.
 */
export class Builder<T extends Row = Row> implements QueryBuilder<T> {
  private columns: string[] = ['*'];
  /**
   * The user's conditions in conjunctive form: groups joined by AND, each group's conditions by OR.
   * `where` opens a group, `orWhere` joins the previous one, so `where(A).where(B).orWhere(C)` is
   * `A AND (B OR C)` — an `orWhere` can never widen the conditions written before it.
   */
  private readonly groups: Condition[][] = [];
  /** `ownedBy()` scopes: always ANDed outside the user's conditions; nothing lifts them. */
  private readonly scopes: Condition[] = [];
  private includeHidden = false;
  private readonly orders: string[] = [];
  private limitValue: number | null = null;
  private offsetValue: number | null = null;
  private trashed: TrashedMode = 'without';
  private eagerNames: string[] = [];
  private readonly tableSql: string;

  constructor(
    private readonly db: Database,
    private readonly tableName: string,
    private readonly options: BuilderOptions<T> = {},
  ) {
    this.tableSql = quoteIdentifier(tableName);
    if (options.softDeleteColumn) quoteIdentifier(options.softDeleteColumn);
    if (options.touchColumn) quoteIdentifier(options.touchColumn);
  }

  get table(): string {
    return this.tableName;
  }

  // ── Building ───────────────────────────────────────────────────────

  select(...columns: string[]): this {
    if (columns.length === 0) {
      this.columns = ['*'];
      return this;
    }
    this.columns = columns.map((c) => (c === '*' ? '*' : quoteIdentifier(c)));
    return this;
  }

  where(column: string, value: Primitive): this;
  where(column: string, operator: Operator, value: Primitive | readonly Primitive[]): this;
  /** A parenthesised group: `where(q => q.where('a', 1).orWhere('b', '=', 2))`. */
  where(group: WhereGroup<T>): this;
  where(column: string | WhereGroup<T>, operatorOrValue?: Primitive | Operator, value?: Primitive | readonly Primitive[]): this {
    if (typeof column === 'function') return this.addGroup('AND', column);
    if (arguments.length < 3) return this.addWhere('AND', column, '=', operatorOrValue);
    return this.addWhere('AND', column, operatorOrValue, value);
  }

  /** ORs with the condition right before it (see `groups`), never with everything before it. */
  orWhere(column: string, operator: Operator, value: Primitive | readonly Primitive[]): this;
  orWhere(group: WhereGroup<T>): this;
  orWhere(column: string | WhereGroup<T>, operator?: Operator, value?: Primitive | readonly Primitive[]): this {
    if (typeof column === 'function') return this.addGroup('OR', column);
    return this.addWhere('OR', column, operator, value);
  }

  whereNull(column: string): this {
    this.push('AND', { sql: `${quoteIdentifier(column)} IS NULL`, params: [] });
    return this;
  }

  whereNotNull(column: string): this {
    this.push('AND', { sql: `${quoteIdentifier(column)} IS NOT NULL`, params: [] });
    return this;
  }

  /**
   * The owner scope: `column = value` ANDed outside every user condition (like the soft-delete scope),
   * so no `orWhere`, group or `withTrashed()` can widen it. Reads, counts, pages, updates and deletes all
   * carry it. Use it for `user_id = ctx.user.id`.
   */
  ownedBy(column: string, value: Primitive): this {
    const col = quoteIdentifier(column);
    const param = encodeValue(value);
    // A null owner would match nothing with `=`; refuse it instead of silently returning no rows.
    if (param === null) throw new AppError('internal', 'db.errors.invalid_value');
    this.scopes.push({ sql: `${col} = ?`, params: [param] });
    return this;
  }

  /** Keep the model's `hidden` columns in the rows read (internal code only: never serialise these rows). */
  withHidden(): this {
    this.includeHidden = true;
    return this;
  }

  private push(boolean: 'AND' | 'OR', condition: Condition): void {
    const last = this.groups[this.groups.length - 1];
    if (boolean === 'OR' && last) last.push(condition);
    else this.groups.push([condition]);
  }

  private addGroup(boolean: 'AND' | 'OR', build: WhereGroup<T>): this {
    if (typeof build !== 'function') throw new AppError('internal', 'db.errors.invalid_value');
    const sub = new Builder<T>(this.db, this.tableName);
    build(sub);
    if (sub.scopes.length > 0) throw new AppError('internal', 'db.errors.invalid_value');
    const { sql, params } = sub.compileUserWhere();
    // One AND-part is already atomic (a condition, or an OR list compiled in parentheses).
    if (sql) this.push(boolean, { sql: sub.groups.length > 1 ? `(${sql})` : sql, params });
    return this;
  }

  orderBy(column: string, direction: 'asc' | 'desc' = 'asc'): this {
    if (direction !== 'asc' && direction !== 'desc') throw new AppError('internal', 'db.errors.invalid_value');
    this.orders.push(`${quoteIdentifier(column)} ${direction.toUpperCase()}`);
    return this;
  }

  limit(n: number): this {
    this.limitValue = assertNonNegativeInteger(n);
    return this;
  }

  offset(n: number): this {
    this.offsetValue = assertNonNegativeInteger(n);
    return this;
  }

  /** Include soft-deleted rows. */
  withTrashed(): this {
    this.trashed = 'with';
    return this;
  }

  /** Only soft-deleted rows. */
  onlyTrashed(): this {
    this.trashed = 'only';
    return this;
  }

  /**
   * Eager-loads relations declared in the model's `static relations` (`'customer'`, `'customer.bookings'`).
   * Unknown names throw right away; a plain `db.table()` builder has no relations.
   */
  with(...names: string[]): this {
    for (const name of names) {
      const head = typeof name === 'string' ? name.split('.')[0] : undefined;
      if (!head || !this.options.eager || !this.options.eager.has(head)) {
        throw new AppError('internal', 'db.errors.unknown_relation');
      }
      if (!this.eagerNames.includes(name)) this.eagerNames.push(name);
    }
    return this;
  }

  /**
   * `column IN (subquery)`: the subquery must be another Builder (selecting one column), so its SQL
   * is compiled by the builder itself and its values stay bound parameters. With `{ scope: true }` it is
   * a scope like `ownedBy` (ANDed outside the user's conditions, never widened by an `orWhere`).
   */
  whereInQuery(column: string, sub: Builder<Row>, options: { readonly scope?: boolean } = {}): this {
    const col = quoteIdentifier(column);
    if (!(sub instanceof Builder)) throw new AppError('internal', 'db.errors.invalid_value');
    const { sql, params } = sub.toSql();
    const condition = { sql: `${col} IN (${sql})`, params };
    if (options.scope === true) this.scopes.push(condition);
    else this.push('AND', condition);
    return this;
  }

  private addWhere(boolean: 'AND' | 'OR', column: string, operator: unknown, value: unknown): this {
    const col = quoteIdentifier(column);
    if (typeof operator !== 'string' || !OPERATORS.has(operator)) throw new AppError('internal', 'db.errors.invalid_operator');
    const op = operator as Operator;

    if (op === 'in' || op === 'not in') {
      if (!Array.isArray(value)) throw new AppError('internal', 'db.errors.invalid_value');
      const params = (value as readonly unknown[]).map(encodeValue);
      if (params.length === 0) {
        // `x IN ()` matches nothing, `x NOT IN ()` matches everything.
        this.push(boolean, { sql: op === 'in' ? '0 = 1' : '1 = 1', params: [] });
      } else {
        const marks = params.map(() => '?').join(', ');
        this.push(boolean, { sql: `${col} ${op === 'in' ? 'IN' : 'NOT IN'} (${marks})`, params });
      }
      return this;
    }

    if (Array.isArray(value)) throw new AppError('internal', 'db.errors.invalid_value');
    const param = encodeValue(value);
    if (param === null && (op === '=' || op === 'is')) {
      this.push(boolean, { sql: `${col} IS NULL`, params: [] });
    } else if (param === null && (op === '!=' || op === 'is not')) {
      this.push(boolean, { sql: `${col} IS NOT NULL`, params: [] });
    } else {
      // `\` is the LIKE escape character (see escapeLike), so a user's `%` / `_` can be made literal.
      const tail = op === 'like' ? " ESCAPE '\\'" : '';
      this.push(boolean, { sql: `${col} ${op.toUpperCase()} ?${tail}`, params: [param] });
    }
    return this;
  }

  // ── Compiling ──────────────────────────────────────────────────────

  /** The user's conditions only (no scopes), AND of parenthesised OR groups. */
  private compileUserWhere(): { sql: string; params: Primitive[] } {
    const params: Primitive[] = [];
    const parts = this.groups.map((group) => {
      for (const c of group) params.push(...c.params);
      return group.length === 1 ? (group[0] as Condition).sql : `(${group.map((c) => c.sql).join(' OR ')})`;
    });
    return { sql: parts.join(' AND '), params };
  }

  private compileWhere(): { sql: string; params: Primitive[] } {
    // No top-level OR exists (see `groups`), so ANDing the scopes after the user's conditions
    // can never be escaped.
    const user = this.compileUserWhere();
    const parts: string[] = user.sql ? [user.sql] : [];
    const params: Primitive[] = [...user.params];
    for (const scope of this.scopes) {
      parts.push(scope.sql);
      params.push(...scope.params);
    }
    const sd = this.options.softDeleteColumn;
    if (sd && this.trashed !== 'with') {
      parts.push(`${quoteIdentifier(sd)} ${this.trashed === 'only' ? 'IS NOT NULL' : 'IS NULL'}`);
    }
    return { sql: parts.length > 0 ? ` WHERE ${parts.join(' AND ')}` : '', params };
  }

  private compileTail(): { sql: string; params: Primitive[] } {
    let sql = '';
    const params: Primitive[] = [];
    if (this.orders.length > 0) sql += ` ORDER BY ${this.orders.join(', ')}`;
    if (this.limitValue !== null || this.offsetValue !== null) {
      sql += ' LIMIT ?';
      params.push(this.limitValue ?? -1);
      if (this.offsetValue !== null) {
        sql += ' OFFSET ?';
        params.push(this.offsetValue);
      }
    }
    return { sql, params };
  }

  toSql(): { sql: string; params: Primitive[] } {
    const where = this.compileWhere();
    const tail = this.compileTail();
    return {
      sql: `SELECT ${this.columns.join(', ')} FROM ${this.tableSql}${where.sql}${tail.sql}`,
      params: [...where.params, ...tail.params],
    };
  }

  /** WHERE for update/delete; with a limit/offset/order it targets those rows through `rowid`. */
  private compileMutationWhere(): { sql: string; params: Primitive[] } {
    const where = this.compileWhere();
    if (this.limitValue === null && this.offsetValue === null) return where;
    const tail = this.compileTail();
    return {
      sql: ` WHERE "rowid" IN (SELECT "rowid" FROM ${this.tableSql}${where.sql}${tail.sql})`,
      params: [...where.params, ...tail.params],
    };
  }

  private decode(row: Row): T {
    const decoded = this.options.decode ? this.options.decode(row) : (row as T);
    const hidden = this.options.hidden;
    if (!hidden || hidden.length === 0 || this.includeHidden) return decoded;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(decoded)) if (!hidden.includes(key)) out[key] = value;
    return out as T;
  }

  private encode(values: Readonly<Record<string, unknown>>): Record<string, Primitive> {
    return this.options.encode ? this.options.encode(values) : encodeAll(values);
  }

  private now(): string {
    return (this.options.now ? this.options.now() : new Date()).toISOString();
  }

  // ── Running ────────────────────────────────────────────────────────

  async get(): Promise<T[]> {
    const { sql, params } = this.toSql();
    const rows = await this.db.select(sql, params);
    const decoded = rows.map((r) => this.decode(r));
    await this.loadEager(decoded);
    return decoded;
  }

  private async loadEager(rows: T[]): Promise<void> {
    if (this.eagerNames.length === 0 || rows.length === 0 || !this.options.eager) return;
    await this.options.eager.load(rows as unknown as Record<string, unknown>[], this.eagerNames);
  }

  async first(): Promise<T | null> {
    const saved = this.limitValue;
    this.limitValue = 1;
    try {
      const { sql, params } = this.toSql();
      const row = await this.db.first(sql, params);
      if (!row) return null;
      const decoded = this.decode(row);
      await this.loadEager([decoded]);
      return decoded;
    } finally {
      this.limitValue = saved;
    }
  }

  async firstOrFail(): Promise<T> {
    const row = await this.first();
    if (!row) throw new AppError('not_found', 'db.errors.not_found');
    return row;
  }

  async count(): Promise<number> {
    const where = this.compileWhere();
    let sql = `SELECT COUNT(*) AS "aggregate" FROM ${this.tableSql}${where.sql}`;
    let params = where.params;
    if (this.limitValue !== null || this.offsetValue !== null) {
      const tail = this.compileTail();
      sql = `SELECT COUNT(*) AS "aggregate" FROM (SELECT 1 FROM ${this.tableSql}${where.sql}${tail.sql})`;
      params = [...where.params, ...tail.params];
    }
    const row = await this.db.first<{ aggregate: number }>(sql, params);
    return Number(row?.aggregate ?? 0);
  }

  /** `page` is 1-based (bad input falls back to 1); `perPage` is clamped to 1..{@link MAX_PER_PAGE}. */
  async paginate(page: number, perPage: number = DEFAULT_PER_PAGE): Promise<Page<T>> {
    const size = Number.isFinite(perPage) ? Math.min(MAX_PER_PAGE, Math.max(1, Math.floor(perPage))) : DEFAULT_PER_PAGE;
    // Clamped so (p - 1) * size stays a safe integer: paginate(1e20) is an empty page, not a 500.
    const p = Number.isFinite(page) ? Math.min(maxPage(size), Math.max(1, Math.floor(page))) : 1;
    const savedLimit = this.limitValue;
    const savedOffset = this.offsetValue;
    this.limitValue = null;
    this.offsetValue = null;
    try {
      const total = await this.count();
      this.limitValue = size;
      this.offsetValue = (p - 1) * size;
      const data = await this.get();
      return { data, meta: { page: p, perPage: size, total, lastPage: Math.max(1, Math.ceil(total / size)) } };
    } finally {
      this.limitValue = savedLimit;
      this.offsetValue = savedOffset;
    }
  }

  async insert(values: Partial<T>): Promise<number> {
    const encoded = this.encode(values as Readonly<Record<string, unknown>>);
    const keys = Object.keys(encoded);
    if (keys.length === 0) {
      const res = await this.db.execute(`INSERT INTO ${this.tableSql} DEFAULT VALUES`);
      return res.lastRowId ?? 0;
    }
    const cols = keys.map(quoteIdentifier).join(', ');
    const marks = keys.map(() => '?').join(', ');
    const res = await this.db.execute(
      `INSERT INTO ${this.tableSql} (${cols}) VALUES (${marks})`,
      keys.map((k) => encoded[k] ?? null),
    );
    return res.lastRowId ?? 0;
  }

  async update(values: Partial<T>): Promise<number> {
    const encoded = this.encode(values as Readonly<Record<string, unknown>>);
    const touch = this.options.touchColumn;
    if (touch && !(touch in encoded) && Object.keys(encoded).length > 0) encoded[touch] = this.now();
    return this.runUpdate(encoded);
  }

  private async runUpdate(encoded: Record<string, Primitive>): Promise<number> {
    const keys = Object.keys(encoded);
    if (keys.length === 0) return 0;
    const set = keys.map((k) => `${quoteIdentifier(k)} = ?`).join(', ');
    const where = this.compileMutationWhere();
    const res = await this.db.execute(`UPDATE ${this.tableSql} SET ${set}${where.sql}`, [
      ...keys.map((k) => encoded[k] ?? null),
      ...where.params,
    ]);
    return res.changes;
  }

  /** On a soft-deleting model this stamps `deleted_at`; use `forceDelete()` to remove rows. */
  async delete(): Promise<number> {
    const sd = this.options.softDeleteColumn;
    if (sd) return this.runUpdate({ [sd]: this.now() });
    return this.forceDelete();
  }

  /** Removes the rows for real, even on a soft-deleting model. */
  async forceDelete(): Promise<number> {
    const where = this.compileMutationWhere();
    const res = await this.db.execute(`DELETE FROM ${this.tableSql}${where.sql}`, where.params);
    return res.changes;
  }

  /** Clears `deleted_at` on the matching (trashed) rows. */
  async restore(): Promise<number> {
    const sd = this.options.softDeleteColumn;
    if (!sd) return 0;
    if (this.trashed === 'without') this.trashed = 'with';
    return this.runUpdate({ [sd]: null });
  }
}
