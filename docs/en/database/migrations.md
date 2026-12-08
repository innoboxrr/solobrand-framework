---
title: Migrations
outline: deep
---

# Migrations

Migrations are version control for your D1 schema. Each one is a small object with a `name`, an `up` and a `down`. Each one runs in **one D1 batch** together with its row in the `_migrations` ledger, so a migration either applies entirely or not at all.

## Creating migrations

A migration is a value of type `Migration`:

```ts
import type { Migration } from '@solobrand/db';

const migration: Migration = {
  name: '2026_11_27_100000_create_products',
  up(schema) {
    schema.create('products', (t) => {
      t.id();
      t.foreignId('user_id').constrained().cascadeOnDelete();
      t.string('name', 120);
      t.money('price');
      t.boolean('active').default(true);
      t.timestamps();
      t.softDeletes();
      t.unique(['user_id', 'name']);
    });
  },
  down(schema) {
    schema.dropIfExists('products');
  },
};

export default migration;
```

### Naming

The name is the file name, and migrations run **in name order**. It must match `YYYY_MM_DD_HHMMSS_slug`, with a lowercase snake_case slug. `migrationName` builds one from a date (in UTC) and a description:

```ts
import { migrationName } from '@solobrand/db';

migrationName(new Date('2026-11-27T10:00:00Z'), 'create products'); // '2026_11_27_100000_create_products'
```

`sortMigrations` sorts a list the same way the migrator does, and refuses duplicate and malformed names.

### Where migrations live

In an app, migrations live in `database/migrations/`, and `database/migrations/index.ts` exports them in order as `migrations`. `database/index.ts` puts the auth tables first:

```ts
import { authMigrations } from '@solobrand/auth';
import { migrations } from './migrations/index.js';

export const allMigrations: readonly Migration[] = [...authMigrations, ...migrations];
```

`sb build`, the tests and the deploy all read this list. `sb generate` writes one migration per model in `app.json` (named `2026_01_01_1000NN_create_<table>`, parents first). Add your own migrations to the index, with names that sort after the tables they depend on.

::: tip The auth tables
`users`, `sessions`, `api_tokens`, `email_verifications`, `password_resets` and `auth_attempts` belong to `@solobrand/auth` (`authMigrations`). Don't create or alter them in your own migrations.
:::

## Schema builder

`up` and `down` receive a `Schema`. Its methods collect statements; `toSql()` returns them.

| Method | |
|---|---|
| `create(table, (t) => …)` | create a table |
| `table(table, (t) => …)` | alter a table |
| `drop(table)` / `dropIfExists(table)` | drop a table |
| `rename(from, to)` | rename a table |
| `toSql()` | the statements collected so far |

You can run a schema on its own, which is how you see the DDL a migration produces:

```ts
import { createSchema } from '@solobrand/db';

const schema = createSchema();
migration.up(schema);
schema.toSql();
// CREATE TABLE "products" ( "id" INTEGER PRIMARY KEY AUTOINCREMENT, … )
// CREATE UNIQUE INDEX "products_user_id_name_unique" ON "products" ("user_id", "name")
```

### Altering tables

```ts
up(schema) {
  schema.table('products', (t) => {
    t.text('description').nullable();
    t.dropColumn('legacy_code');
  });
},
```

`table()` uses SQLite's `ALTER TABLE ADD COLUMN` and `DROP COLUMN` when it can. When it can't (dropping a foreign-key or primary-key column, adding a `NOT NULL` column without a default, or adding an `id`), it **rebuilds the table** inside the migration's batch: it copies the rows to a scratch table, recreates the table under its real name, copies the rows back and recreates the indexes. The table is never renamed, so child tables keep their `REFERENCES`.

A rebuild is refused in two cases, so you never lose data:

- `db.schema.rebuild_would_cascade`: another table references this one with `ON DELETE CASCADE` or `SET NULL`. Dropping the old table would delete or null those children.
- `db.schema.rebuild_needs_state`: no migration created this table, so its columns aren't known.

`renameColumn`, `dropIndex`, `dropForeign` and `change()` aren't available in this version.

### Indexes

```ts
t.string('email').unique();               // "users_email_unique"
t.datetime('starts_at').index();          // "events_starts_at_index"
t.unique(['user_id', 'name']);            // "products_user_id_name_unique"
t.index(['user_id', 'created_at'], 'products_recent');
```

Index names follow Laravel's convention (`table_column_unique`, `table_a_b_index`), unless you pass one.

## Column types

Every column is `NOT NULL` unless you call `.nullable()`. SQLite has few types, so the schema builder adds `CHECK` constraints that make the database enforce what the type promises:

| Blueprint | SQLite |
|---|---|
| `id(name = 'id')` | `INTEGER PRIMARY KEY AUTOINCREMENT` |
| `string(name, length = 255)` | `TEXT NOT NULL CHECK (length(name) <= length)` |
| `text(name)` | `TEXT` |
| `integer(name)`, `bigInteger(name)` | `INTEGER CHECK (typeof(name) IN ('integer', 'null'))` |
| `boolean(name)` | `INTEGER CHECK (name IN (0, 1))` |
| `datetime(name)`, `date(name)` | `TEXT` (ISO 8601) |
| `json(name)` | `TEXT CHECK (json_valid(name))` |
| `money(name)` | `INTEGER` with the integer check: minor units only (see [Money](./money)) |
| `foreignId(name)` | `INTEGER` with the integer check |
| `timestamps()` | nullable `created_at`, `updated_at` |
| `softDeletes()` | nullable `deleted_at` |
| `dropColumn(name)` | `ALTER TABLE … DROP COLUMN`, or a rebuild |
| `renameColumn(from, to)` | `ALTER TABLE … RENAME COLUMN`. Only in `table()`, before what is added or dropped. The schema state follows it (type, nullability, default, indexes and other tables' `REFERENCES` move to the new name), so a later migration sees the column by its new name (P24-135) |

### Modifiers

Every column definition supports `.nullable()`, `.default(value)`, `.unique()` and `.index()`. Defaults are escaped as SQL literals. Quotes are doubled, and `NaN`, `Infinity` and NUL bytes are refused.

### Foreign keys

```ts
t.foreignId('user_id').constrained().cascadeOnDelete();        // REFERENCES "users" ("id") ON DELETE CASCADE
t.foreignId('category_id').nullable().constrained().nullOnDelete();
t.foreignId('author_id').constrained('users', 'id');
```

`constrained(table?, column = 'id')` guesses the table from the column name (`user_id` → `users`). D1 always runs with foreign keys on, so every `constrained()` is enforced. A violation reaches your code as `AppError('conflict')`.

There is no `float` or `decimal` column. Money is `money()`.

### Identifiers

Table, column, index and foreign-key names must be plain identifiers (`[A-Za-z_][A-Za-z0-9_]*`). They are quoted, and anything else is refused rather than escaped.

## Running migrations

`createMigrator(db, migrations, { now? })` returns a `Migrator`:

```ts
import { createDatabase, createMigrator } from '@solobrand/db';

const migrator = createMigrator(createDatabase(env.DB), allMigrations);

await migrator.status();     // [{ name, applied, appliedAt }]
await migrator.pending();    // [{ name, sql: [...] }]: what migrate() would run, without running it
await migrator.migrate();    // ['2026_11_27_100000_create_products']: the names applied
await migrator.rollback();   // undo the last batch; rollback(2) undoes the last two
```

- `migrate()` applies the pending migrations in name order. Each migration and its ledger row is **one** `db.batch`, and the ledger (`_migrations`: `name`, `batch`, `applied_at`) records which run applied it.
- `rollback(steps = 1)` runs `down()` for the last `steps` batches, newest first.
- `status()` and `pending()` are read-only. They don't even create the ledger. `pending()` lists the DDL only, not the ledger insert.

### From the command line <Badge type="warning" text="under construction" />

`sb migrate [--rollback] [--pretend]` is part of the CLI contract but isn't implemented yet. In tests, `createTestApp` applies the migrations to a fresh database for you (see [Testing](../testing)).

### On deploy

`sb build` runs every migration's `up()` against an in-memory schema (no database involved) and puts the resulting SQL in the deploy bundle. SoloBrand applies the migrations your app's `_migrations` ledger doesn't have yet. See [Deploying to SoloBrand](../deployment).
