# @solobrand/db · schema + migrations

`src/schema/**` (Schema + Blueprint → SQLite/D1 DDL) and `src/migrations/**`
(Migrator over the `Database` contract). The integrator re-exports
`schema/index.ts` and `migrations/index.ts` from the package index.

```ts
export const createReservas: Migration = {
  name: migrationName(new Date('2026-11-27T10:00:00Z'), 'create reservas'), // 2026_11_27_100000_create_reservas
  up: (schema) => schema.create('reservas', (t) => {
    t.id();
    t.foreignId('user_id').constrained().cascadeOnDelete();
    t.string('cliente', 120);
    t.money('total_cents');
    t.datetime('fecha').index();
    t.timestamps();
    t.softDeletes();
  }),
  down: (schema) => schema.drop('reservas'),
};

const migrator = createMigrator(db, [createReservas]);
await migrator.pending();   // [{ name, sql: [...] }]: the deploy rehearses with this
await migrator.migrate();   // ['2026_11_27_100000_create_reservas']
await migrator.rollback();  // last batch
```

## What the DDL looks like

| Blueprint | SQLite |
|---|---|
| `id()` | `INTEGER PRIMARY KEY AUTOINCREMENT` |
| `string(n, len = 255)` | `TEXT NOT NULL CHECK (length(n) <= len)` |
| `text`, `datetime`, `date` | `TEXT` (datetimes are ISO-8601 text) |
| `integer`, `bigInteger`, `foreignId` | `INTEGER CHECK (typeof(n) IN ('integer','null'))` |
| `money` | same: integral minor units; `19.99` or `'abc'` is refused by the database |
| `boolean` | `INTEGER CHECK (n IN (0, 1))` |
| `json` | `TEXT CHECK (json_valid(n))` |
| `foreignId().constrained(table?, col = 'id')` | `REFERENCES "users" ("id")` (`user_id` → `users`), `cascadeOnDelete()` / `nullOnDelete()` |
| `timestamps()` / `softDeletes()` | nullable `created_at`, `updated_at` / `deleted_at` |
| `.unique()`, `unique([...])`, `.index()`, `index([...])` | `CREATE [UNIQUE] INDEX "table_col_unique" / "table_a_b_index"` |

Everything is NOT NULL unless `.nullable()`. **Foreign keys:** D1 always runs
with `PRAGMA foreign_keys = ON` (the test fake does too), so every `constrained()`
is enforced.

`table()` alterations use `ALTER TABLE ADD/DROP COLUMN` when SQLite can (a
dropped column's indexes are dropped first). It **rebuilds the table** when it
cannot: dropping a FK/PK column, adding a NOT NULL column without a default, or
adding an `id`. The rebuild runs inside the migration's batch:
`PRAGMA defer_foreign_keys = ON` → copy to `__sb_rebuild_<table>` → `DROP` →
`CREATE` under the real name → copy back → drop scratch → recreate indexes.
Two SQLite facts shape it (both proven by tests): in a transaction
`foreign_keys = OFF` does nothing, and with FKs on, a rename rewrites the
children's REFERENCES. So the table is never renamed, and **a rebuild of a
table that a child references with ON DELETE CASCADE / SET NULL is refused**
(`db.schema.rebuild_would_cascade`): the implicit DELETE of `DROP TABLE` would
wipe or null those children. A rebuild needs to know the table's columns: the
migrator replays the applied migrations' `up()` (pure, nothing runs) to get
them. On a table no migration created, `table()` does what ALTER can and refuses
a rebuild (`db.schema.rebuild_needs_state`).

## Security rules and the test that breaks each

- Identifiers (tables, columns, indexes, FK targets) must be `[A-Za-z_][A-Za-z0-9_]*`
  and are quoted; anything else is refused, never escaped. → `schema.test.ts`
  «refuses any table, column or index name that is not a plain identifier».
- DDL has no bound params, so `DEFAULT` literals are escaped by `sqlLiteral`
  (quotes doubled; NaN/Infinity/NUL refused). → «a string default cannot break out
  of its literal», «refuses non-finite numbers and NUL bytes».
- Money can only hold integers. → «money is an integer».
- A migration is all-or-nothing: its DDL and its `_migrations` row are ONE
  `db.batch`. → `migrator.test.ts` «a failed migration leaves nothing
  half-applied», «each migration is ONE batch that includes its ledger row».
- A rebuild never destroys child rows. → «refuses a rebuild that would fire ON
  DELETE CASCADE / SET NULL», «proves why…», «rebuilds a parent whose children
  reference it without ON DELETE action».
- `status()` and `pending()` are read-only (no ledger is created). → «pending
  returns the SQL migrate() would run, without running anything».
- No migration runs on a wrong replayed state (AUD-02): `migrate()` / `pending()`
  refuse ledger rows whose migration left the code (`db.migrations.orphaned`). →
  `audit.test.ts` «migrate() and pending() refuse while an applied migration is gone».
- A rebuild never drops a live column or fires a live child's ON DELETE (AUD-02):
  before each batch that rebuilds (and in `rollback`), `pragma_table_info` must
  equal the replayed columns (`db.migrations.schema_drift`) and no live child may
  have CASCADE / SET NULL / SET DEFAULT on the table. → «a rebuild is refused when
  the live table has a column the migrations do not know», «…when a live child …
  would cascade», «rollback() checks drift too».
- A rebuild keeps the AUTOINCREMENT counter (AUD-03): `sqlite_sequence` is saved to
  `__sb_rebuild_seq_<table>` and `max(current, saved)` restored in the same batch.
  → «ids of deleted rows are not handed out again».

## Status

**Implemented:** every `Schema` and `Blueprint` method of the frozen contract;
`createSchema(state?)` + `SchemaState`; `createMigrator(db, migrations, { now? })`
(`_migrations` ledger: name, batch, applied_at; `migrate`, `rollback(steps)` by
batch, `status`, `pending`); `migrationName(date, slug)` (UTC
`YYYY_MM_DD_HHMMSS_slug`); `sortMigrations` (refuses duplicate and malformed
names); translation keys `db.schema.*` / `db.migrations.*` in es and en
(`schemaMessages`, `migrationMessages`).

**Tested:** 46 tests (incl. `src/exports.test.ts`) on in-memory SQLite (better-sqlite3, devDependency only,
via `migrations/sqlite-database.testkit.js`, plain JS so it never reaches `dist`):
DDL runs, constraints bite, rebuilds keep rows/indexes/FKs, failed migrations
leave nothing, rollback restores `sqlite_master` exactly, `pending()` equals
what `migrate()` sends.

**Left:**
- `pending()` returns the DDL; the ledger `INSERT` (bound params) is added by
  `migrate()` and is not in the list.
- No `change()` / `renameColumn` / `dropIndex` / `dropForeign`: the frozen
  contract has none. Adding them later fits the same rebuild path.
- ~~A rebuild resets `sqlite_sequence`~~ — fixed (AUD-03, 467b809).
- The integrator should run one rebuild migration on real D1 (`wrangler d1
  migrations` / Miniflare) to confirm `defer_foreign_keys`, the drift check's
  `pragma_table_info` / `pragma_foreign_key_list` reads and the `sqlite_sequence`
  restore behave there as in SQLite.
- ~~Proposal: `ForeignDefinition.nullable()` returns `ForeignDefinition`~~ — applied in 483a46f.
