# @solobrand/db

Models, query builder and migrations over Cloudflare D1.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Usage

```ts
import { createDatabase, Model } from '@solobrand/db';

const db = createDatabase(env.DB);

class Booking extends Model<BookingAttrs> {
  static override table = 'bookings';
  static override softDeletes = true;
  static override fillable = ['customer_id', 'date', 'party_size', 'total_cents'];
  static override hidden = ['internal_note'];
  static override casts = { date: 'datetime', total_cents: 'money', confirmed: 'boolean', extras: 'json' } as const;
}

const page = await Booking.query<BookingAttrs>(db).where('customer_id', user.id).orderBy('date', 'desc').paginate(1);
const r = await Booking.create(db, input);      // only `fillable` keys are written
await r.update({ party_size: 4 });                // fillable again; touches updated_at
await r.delete();                               // soft delete (deleted_at)
await Booking.query(db).onlyTrashed().get();    // withTrashed() / onlyTrashed()
const customer = await r.belongsTo(Customer);     // customer_id → customers.id
const children = await customer!.hasMany(Booking).get();
```

### Eager loading and many-to-many

```ts
import { Model, belongsTo, hasMany, belongsToMany } from '@solobrand/db';

class Post extends Model {
  static override table = 'posts';
  static override relations = {
    customer: belongsTo(() => Customer),            // posts.customer_id → customers.id
    comments: hasMany(() => Comment),       // comments.post_id → posts.id
    tags: belongsToMany(() => Tag),               // pivot post_tag (post_id, tag_id)
  };
}

const posts = await Post.query(db).with('customer', 'tags', 'comments.author').paginate(1);
posts.data[0].customer;                            // a Customer instance (or null); hasMany/belongsToMany: arrays
await post.load('tags');                          // on one instance

const tags = post.belongsToMany(Tag);             // a query: .where(...).get(), .count(), ...
await tags.attach([1, 2]);                        // skips links that already exist
await tags.detach(2);                             // detach() with no ids unlinks all
await tags.sync([2, 3]);                          // → { attached: [3], detached: [1] }, one D1 batch
```

Pass `{ table, foreignPivotKey, relatedPivotKey, parentKey, relatedKey }` to `belongsToMany` (and `{ foreignKey, ownerKey }` /
`{ foreignKey, localKey }` to `belongsTo` / `hasMany`) when the names don't follow the defaults.

Wire the app's logger and clock once at boot: `configureModels({ logger, dev: env.APP_ENV === 'development', now: () => clock.now() })`.
Merge `dbMessages` (es/en) into the Translator.

## Status

Sub-front QUERIES + MODELS (`src/database`, `src/query`, `src/model`). Schema/Blueprint/Migrator belong to the
other sub-front (`src/schema`, `src/migrations`), see below; the real `createMigrator` is exported from the index (f8ac3dd).

**Implemented**
- `createDatabase(d1)`: `select` / `first` / `execute` (changes + lastRowId) / `batch` (D1 batch, all or nothing) / `table()`.
  Booleans bind as 1/0; non-primitive or non-finite params are refused. `UNIQUE` / `FOREIGN KEY` failures become
  `AppError('conflict')` with a translation key (the driver message, with table/column names, is not exposed).
- `Builder` (implements the frozen `QueryBuilder`): `select`, `where` (2 and 3 args), `orWhere`, `whereNull`,
  `whereNotNull`, `orderBy`, `limit`, `offset`, `get`, `first`, `firstOrFail` (`not_found`), `count`,
  `paginate` (total + lastPage; page ≥ 1, perPage clamped 1..100), `insert`, `update`, `delete`, `toSql`.
  Extras: `withTrashed`, `onlyTrashed`, `restore`, `forceDelete`.
  - Every value is a bound parameter. Every identifier is validated against `^[A-Za-z_][A-Za-z0-9_]*$`
    (`table.column` allowed, each part validated) and double-quoted; operators and order directions are
    checked at runtime too (JS callers).
  - `in` / `not in` take arrays (empty `in` matches nothing); `where(col, null)` → `IS NULL`.
  - **`orWhere` ORs with the condition right before it** (SEC-004): `where(A).where(B).orWhere(C)` is
    `A AND (B OR C)` — never `(A AND B) OR C` as in Laravel. An `orWhere` can't widen what came before it.
    For other shapes use groups: `where(q => q.where(...).orWhere(...))`, `orWhere(q => ...)`.
  - **`ownedBy(column, value)`**: the owner scope (`user_id = ctx.user.id`), ANDed outside every user
    condition like the soft-delete scope; nothing lifts it (not `orWhere`, groups or `withTrashed()`);
    a null owner is refused. Reads, counts, pages, updates and deletes all carry it.
  - `update`/`delete` with `limit`/`offset` only touch those rows (via a `rowid` subquery).
- `Model`: `query(db)` (casts applied, soft-delete scope, `updated_at` touched on update), `find`, `findOrFail`,
  `create` (fillable; dropped keys reported via `logger.warn('db.mass_assignment.discarded')` when `dev`),
  `hydrate` / `hydrateMany`, instance `update` / `delete` (soft when `softDeletes`) / `forceDelete` / `restore` /
  `trashed` / `refresh` / `getKey` / `attach(db)`, `toJSON` without `hidden` (dates as ISO), `belongsTo` / `hasMany`.
  - Timestamps `created_at` / `updated_at` / `deleted_at` in UTC ISO; they are never mass-assignable.
  - Casts: `integer` (safe integers, integer strings), `boolean` (0/1), `datetime` (UTC ISO ↔ `Date`), `json`,
    `money` (integer minor units only — `12.5`, `'1250'`, NaN, unsafe integers → `validation_failed`), `string`.
- `dbMessages`: every key in es and en.
- Eager loading: `static relations = { name: belongsTo(() => X) | hasMany(() => X) | belongsToMany(() => X) }`,
  `query(db).with('a', 'a.b')` (dotted = nested) on `get` / `first` / `firstOrFail` / `paginate`, and `instance.load(...)`.
  One query per relation level (keys chunked at 90 to stay under D1's 100 bound parameters), never one per row.
  Loaded values are model instances, so their own `hidden` applies when the parent is serialised. Unknown names
  (prototype keys included) throw before any query.
- `belongsToMany`: `instance.belongsToMany(X, options?)` → `BelongsToManyBuilder` (a full builder through
  `WHERE key IN (SELECT … FROM pivot WHERE parent = ?)`) with `attach`, `detach`, `sync` (one batch, all or nothing)
  and `relatedIds`. Default pivot: both class names in snake_case, sorted, joined by `_`.
- `Builder.whereInQuery(column, builder)`: `IN (subquery)`; only another `Builder` is accepted, never raw SQL.
- **`hidden` on reads** (SEC-005): rows from `Model.query(db)`, `hasMany` and `belongsToMany` come back without the
  model's `hidden` columns; `.withHidden()` keeps them for internal code. Instances (`find`, `create`, eager-loaded
  relations) keep the attributes and hide them in `toJSON()`. `db.table()` knows no model and hides nothing.
- Contract: `where(fn)` / `orWhere(fn)` / `ownedBy` / `withHidden` and the `orWhere` rule are part of the frozen
  `QueryBuilder` type (accepted in `CONTRACT-CHANGES.md`), so `db.table()` has them too.
- Note: `Model.query` returns `Builder<T>` (a subtype of the frozen `QueryBuilder<T>`), so `withTrashed()` chains.

**Tested** (`test/`, 115 tests, fake D1 over Node's built-in `node:sqlite` — no extra dependency): every builder
method; identifier injection in every position (where/orWhere/whereNull/orderBy/select/table/insert/update keys,
relation keys); unknown operators/directions; hostile values stored literally; soft-delete scope vs `orWhere`;
batch rollback; conflict mapping; mass-assignment drops (id, flags, timestamps) and the dev report; every cast
incl. money rejections; `hidden` never in `toJSON`/`JSON.stringify`; relations; eager loading (query counts,
nesting, chunking under 100 params, hidden attributes of loaded relations, unknown/prototype relation names);
belongsToMany (subquery SQL, both sides, attach/detach/sync, sync atomicity, hostile pivot names); SEC-004
(`orWhere` grouping, `where(fn)`, `ownedBy` against every escape incl. update/delete/withTrashed) and SEC-005
(hidden on every read path, `withHidden`, instances keep attributes) — plus `security/tests/db`; the audit
regressions in `test/audit.test.ts` (each fails without its fix).

**Audit 2026-11-28** (`security/AUDIT-2026-11-28.md`), fixed in dc4e77c:
- AUD-01: `hasMany` / `belongsToMany` constrain by the parent key as a **scope** (`ownedBy` / `whereInQuery(…, { scope: true })`),
  so `ana.hasMany(Note).orWhere(…)` can never reach bob's rows.
- AUD-04: casts are validated in `metaOf` (unknown or non-string → `db.errors.invalid_cast`), looked up with
  `Object.hasOwn`, and both cast switches throw on `default`: a typo or a column named `toString` never stores NULL.
- AUD-06: `paginate()` clamps the page to `maxPage(perPage)`, so the offset is always a safe integer.
- AUD-09: every `like` compiles with `ESCAPE '\'`; `escapeLike(term)` makes a user's `%` `_` `\` literal
  (`` where('title', 'like', `%${escapeLike(q)}%`) ``).

**Left**
- Default relation keys come from the class name (`Customer` → `customer_id`): pass keys explicitly if the bundle
  minifies class names.
- No `hasOne` / polymorphic relations, pivot columns (extra data or pivot timestamps), eager-load constraints
  (`with({ tags: q => … })`), `increment`, or chunked iteration yet.
- A relation name that equals a column overwrites that attribute on load: name relations apart from columns.
- `refresh()` drops loaded relations; call `load()` again.
- Tests use `node:sqlite` (Node ≥ 22.5); the testing front may move them onto Miniflare's D1.
- F4 generator still has to emit the owner filter through `ownedBy()`, search all `searchable` fields in one group
  (SEC-004) and wrap the search term with `escapeLike()` (AUD-09).

### Sub-front SCHEMA + MIGRATIONS (`src/schema`, `src/migrations`)

(Its console was archived; maintained by the queries + models console since the 2026-11-28 audit.)

Full notes (DDL table, rebuild strategy, security rules → tests): [`src/migrations/README.md`](src/migrations/README.md).

**Implemented**
- `createSchema(state?)`: every frozen `Schema` / `Blueprint` method as SQLite/D1 DDL: `id` autoincrement,
  `string` with a length CHECK, `money` / `integer` / `bigInteger` / `foreignId` integral by CHECK, `boolean` 0/1,
  `json` `json_valid`, `foreignId().constrained()` (table guessed) + `cascadeOnDelete` / `nullOnDelete`,
  `timestamps`, `softDeletes`, Laravel index names (`table_col_unique`, `table_a_b_index`).
- `table()`: native `ALTER TABLE ADD/DROP COLUMN` when SQLite can; otherwise a table rebuild inside the
  migration's batch (`defer_foreign_keys`, the table is never renamed so children keep their REFERENCES).
  A rebuild that would fire ON DELETE CASCADE / SET NULL on a child is refused (`db.schema.rebuild_would_cascade`).
- `createMigrator(db, migrations, { now? })`: `_migrations` ledger (name, batch, applied_at); each migration and
  its ledger row in ONE `db.batch`; `rollback(steps)` by batch; read-only `status()` and `pending()`.
- AUD-02 (e39faea): `migrate()` and `pending()` refuse ledger rows whose migration left the code
  (`db.migrations.orphaned`); before each batch that rebuilds a table (and in `rollback`), the live
  `pragma_table_info` must match the replayed state (`db.migrations.schema_drift`) and no live child may have
  ON DELETE CASCADE / SET NULL / SET DEFAULT on it (`db.schema.rebuild_would_cascade`). `status()` still lists orphans.
- AUD-03 (e39faea): a rebuild saves `sqlite_sequence` and restores `max(current, saved)` in the same batch, so the
  ids of deleted rows are never handed out again.
- `migrationName(date, slug)` (UTC `YYYY_MM_DD_HHMMSS_slug`), `sortMigrations` (refuses duplicate/malformed names),
  `schemaMessages` / `migrationMessages` (es + en).
- Contract: `ForeignDefinition.nullable()/default()/unique()/index()` return `ForeignDefinition` (48a933c).

**Tested** (`src/schema/*.test.ts`, `src/migrations/*.test.ts`, `src/exports.test.ts`: 46 tests, in-memory SQLite via
better-sqlite3, devDependency only): the DDL runs and its constraints bite; hostile identifiers and DEFAULT literals;
rebuilds keep rows, indexes and FKs; the cascade refusal and the data loss it prevents; a failed migration leaves
nothing; rollback restores `sqlite_master` exactly; `pending()` equals what `migrate()` sends. Red-team review of the
DDL (security/FINDINGS.md, @ 9cb859f): no findings. Audit regressions in `src/migrations/audit.test.ts`: orphans,
column drift, an unknown cascading child, drift on rollback, AUTOINCREMENT kept (each fails without its fix).

**Left**
- `pending()` lists the DDL, not the ledger `INSERT`.
- No `change()` / `renameColumn` / `dropIndex` / `dropForeign` (not in the contract).
- Run one rebuild migration on real D1 (Miniflare / `wrangler d1`) to confirm `defer_foreign_keys`, the
  `pragma_table_info` / `pragma_foreign_key_list` reads of the drift check and the `sqlite_sequence` restore behave as
  in SQLite (tested on SQLite only).

TERMINADO 2026-11-28
