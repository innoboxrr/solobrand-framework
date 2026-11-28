# @solobrand/db

Models, query builder and migrations over Cloudflare D1.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Usage

```ts
import { createDatabase, Model } from '@solobrand/db';

const db = createDatabase(env.DB);

class Reserva extends Model<ReservaAttrs> {
  static override table = 'reservas';
  static override softDeletes = true;
  static override fillable = ['cliente_id', 'fecha', 'personas', 'total_cents'];
  static override hidden = ['nota_interna'];
  static override casts = { fecha: 'datetime', total_cents: 'money', confirmada: 'boolean', extras: 'json' } as const;
}

const page = await Reserva.query<ReservaAttrs>(db).where('cliente_id', user.id).orderBy('fecha', 'desc').paginate(1);
const r = await Reserva.create(db, input);      // only `fillable` keys are written
await r.update({ personas: 4 });                // fillable again; touches updated_at
await r.delete();                               // soft delete (deleted_at)
await Reserva.query(db).onlyTrashed().get();    // withTrashed() / onlyTrashed()
const cliente = await r.belongsTo(Cliente);     // cliente_id → clientes.id
const hijas = await cliente!.hasMany(Reserva).get();
```

Wire the app's logger and clock once at boot: `configureModels({ logger, dev: env.APP_ENV === 'development', now: () => clock.now() })`.
Merge `dbMessages` (es/en) into the Translator.

## Status

Sub-front QUERIES + MODELS (`src/database`, `src/query`, `src/model`). Schema/Blueprint/Migrator belong to the
other sub-front (`src/schema`, `src/migrations`); `createMigrator` is still the F0 stub until the integrator wires it.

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
  - Soft-delete scope: user conditions are parenthesised so an `orWhere` can't escape `deleted_at IS NULL`.
  - `update`/`delete` with `limit`/`offset` only touch those rows (via a `rowid` subquery).
- `Model`: `query(db)` (casts applied, soft-delete scope, `updated_at` touched on update), `find`, `findOrFail`,
  `create` (fillable; dropped keys reported via `logger.warn('db.mass_assignment.discarded')` when `dev`),
  `hydrate` / `hydrateMany`, instance `update` / `delete` (soft when `softDeletes`) / `forceDelete` / `restore` /
  `trashed` / `refresh` / `getKey` / `attach(db)`, `toJSON` without `hidden` (dates as ISO), `belongsTo` / `hasMany`.
  - Timestamps `created_at` / `updated_at` / `deleted_at` in UTC ISO; they are never mass-assignable.
  - Casts: `integer` (safe integers, integer strings), `boolean` (0/1), `datetime` (UTC ISO ↔ `Date`), `json`,
    `money` (integer minor units only — `12.5`, `'1250'`, NaN, unsafe integers → `validation_failed`), `string`.
- `dbMessages`: every key in es and en.
- Note: `Model.query` returns `Builder<T>` (a subtype of the frozen `QueryBuilder<T>`), so `withTrashed()` chains.

**Tested** (`test/`, 76 tests, fake D1 over Node's built-in `node:sqlite` — no extra dependency): every builder
method; identifier injection in every position (where/orWhere/whereNull/orderBy/select/table/insert/update keys,
relation keys); unknown operators/directions; hostile values stored literally; soft-delete scope vs `orWhere`;
batch rollback; conflict mapping; mass-assignment drops (id, flags, timestamps) and the dev report; every cast
incl. money rejections; `hidden` never in `toJSON`/`JSON.stringify`; relations.

**Left**
- Default relation keys come from the class name (`Cliente` → `cliente_id`): pass keys explicitly if the bundle
  minifies class names.
- No eager loading (`with`), `belongsToMany`, `whereIn` sub-queries, `increment`, or chunking yet.
- Tests use `node:sqlite` (Node ≥ 22.5); the testing front may move them onto Miniflare's D1.
