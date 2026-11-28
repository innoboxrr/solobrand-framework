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

### Eager loading and many-to-many

```ts
import { Model, belongsTo, hasMany, belongsToMany } from '@solobrand/db';

class Post extends Model {
  static override table = 'posts';
  static override relations = {
    cliente: belongsTo(() => Cliente),            // posts.cliente_id → clientes.id
    comentarios: hasMany(() => Comentario),       // comentarios.post_id → posts.id
    tags: belongsToMany(() => Tag),               // pivot post_tag (post_id, tag_id)
  };
}

const posts = await Post.query(db).with('cliente', 'tags', 'comentarios.autor').paginate(1);
posts.data[0].cliente;                            // a Cliente instance (or null); hasMany/belongsToMany: arrays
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
- Eager loading: `static relations = { name: belongsTo(() => X) | hasMany(() => X) | belongsToMany(() => X) }`,
  `query(db).with('a', 'a.b')` (dotted = nested) on `get` / `first` / `firstOrFail` / `paginate`, and `instance.load(...)`.
  One query per relation level (keys chunked at 90 to stay under D1's 100 bound parameters), never one per row.
  Loaded values are model instances, so their own `hidden` applies when the parent is serialised. Unknown names
  (prototype keys included) throw before any query.
- `belongsToMany`: `instance.belongsToMany(X, options?)` → `BelongsToManyBuilder` (a full builder through
  `WHERE key IN (SELECT … FROM pivot WHERE parent = ?)`) with `attach`, `detach`, `sync` (one batch, all or nothing)
  and `relatedIds`. Default pivot: both class names in snake_case, sorted, joined by `_`.
- `Builder.whereInQuery(column, builder)`: `IN (subquery)`; only another `Builder` is accepted, never raw SQL.
- Note: `Model.query` returns `Builder<T>` (a subtype of the frozen `QueryBuilder<T>`), so `withTrashed()` chains.

**Tested** (`test/`, 94 tests, fake D1 over Node's built-in `node:sqlite` — no extra dependency): every builder
method; identifier injection in every position (where/orWhere/whereNull/orderBy/select/table/insert/update keys,
relation keys); unknown operators/directions; hostile values stored literally; soft-delete scope vs `orWhere`;
batch rollback; conflict mapping; mass-assignment drops (id, flags, timestamps) and the dev report; every cast
incl. money rejections; `hidden` never in `toJSON`/`JSON.stringify`; relations; eager loading (query counts,
nesting, chunking under 100 params, hidden attributes of loaded relations, unknown/prototype relation names);
belongsToMany (subquery SQL, both sides, attach/detach/sync, sync atomicity, hostile pivot names).

**Left**
- Default relation keys come from the class name (`Cliente` → `cliente_id`): pass keys explicitly if the bundle
  minifies class names.
- No `hasOne` / polymorphic relations, pivot columns (extra data or pivot timestamps), eager-load constraints
  (`with({ tags: q => … })`), `increment`, or chunked iteration yet.
- A relation name that equals a column overwrites that attribute on load: name relations apart from columns.
- `refresh()` drops loaded relations; call `load()` again.
- Tests use `node:sqlite` (Node ≥ 22.5); the testing front may move them onto Miniflare's D1.
