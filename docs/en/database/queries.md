---
title: Queries
outline: deep
---

# Queries

Each SoloBrand app has exactly one database: a Cloudflare D1 (SQLite) bound as `DB`. `@solobrand/db` wraps it in a thin `Database` and a fluent query builder in the style of Laravel's. **Every value is a bound parameter.** No API concatenates a value into SQL, and every identifier (table, column) is validated and quoted.

## Running queries

The template's `DatabaseServiceProvider` binds the database at `dbTokens.database`. Inside a request, resolve it from the request container:

```ts
import { dbTokens } from '@solobrand/db';

async handle(ctx: HttpContext) {
  const db = ctx.container.make(dbTokens.database);
  return db.table('posts').where('published', true).get();
}
```

Outside the template, build one yourself with `createDatabase(env.DB)`.

`db.table(name)` starts a builder. These methods run it:

| Method | Returns |
|---|---|
| `get()` | `Promise<T[]>`: every matching row |
| `first()` | `Promise<T \| null>`: the first row |
| `firstOrFail()` | `Promise<T>`, or throws `AppError('not_found')` (404) |
| `count()` | `Promise<number>` |
| `paginate(page, perPage?)` | `Promise<Page<T>>` (see [Pagination](#pagination)) |
| `insert(values)` | `Promise<number>`: the new row id |
| `update(values)` | `Promise<number>`: rows changed |
| `delete()` | `Promise<number>`: rows deleted |

```ts
const id = await db.table('posts').insert({ title: 'Hello', user_id: 1 });
const post = await db.table('posts').where('id', id).firstOrFail();
await db.table('posts').where('id', id).update({ title: 'Hello again' });
await db.table('posts').where('id', id).delete();
```

Choose columns with `select`:

```ts
const titles = await db.table('posts').select('id', 'title').get();
```

`toSql()` returns what the builder would run, without running it. It's handy in tests and audits:

```ts
db.table('posts').where('user_id', 3).orderBy('id', 'desc').toSql();
// { sql: 'SELECT * FROM "posts" WHERE "user_id" = ? ORDER BY "id" DESC', params: [3] }
```

When a statement violates a `UNIQUE` or `FOREIGN KEY` constraint, the driver error becomes `AppError('conflict')` (409) with the key `db.errors.unique_violation` or `db.errors.foreign_key_violation`. The driver's message, which names tables and columns, is never exposed.

::: tip Models
`db.table()` knows nothing about models: no casts, no soft deletes, no `hidden`. For app tables, prefer `Post.query(db)` (see [Models](./models)), which returns the same builder with all of that applied.
:::

## Where clauses

```ts
db.table('posts').where('user_id', 3);                       // "user_id" = ?
db.table('posts').where('views', '>=', 100);
db.table('posts').where('status', 'in', ['draft', 'review']);
db.table('posts').where('title', 'like', '%edge%');
db.table('posts').whereNull('deleted_at').whereNotNull('published_at');
```

The operators are `=`, `!=`, `<`, `<=`, `>`, `>=`, `like`, `in`, `not in`, `is` and `is not`. Anything else throws, even from plain JavaScript. `in` and `not in` take an array, and an empty `in` matches nothing. `where(column, null)` means `IS NULL`.

### orWhere binds to the condition before it

`orWhere(column, operator, value)` takes three arguments, and **it ORs with the condition right before it**, not with everything before it:

```ts
db.table('posts').where('user_id', 3).where('status', 'draft').orWhere('status', '=', 'review');
// "user_id" = ? AND ("status" = ? OR "status" = ?)
```

Laravel would produce `(user_id = 3 AND status = 'draft') OR status = 'review'`, which returns other users' rows. In SoloBrand an `orWhere` can never widen what came before it.

### Grouping

For any other shape, pass a callback to `where` or `orWhere` to build a parenthesized group:

```ts
Post.query(db)
  .where('user_id', user.id)
  .where((q) => q.where('title', 'like', `%${term}%`).orWhere('body', 'like', `%${term}%`));
// "user_id" = ? AND (("title" LIKE ? OR "body" LIKE ?))
```

### Subqueries

`whereInQuery(column, builder)` compiles `column IN (subquery)`. It accepts only another builder, never raw SQL:

```ts
const mine = Comment.query(db).select('post_id').where('user_id', user.id);
const posts = await Post.query(db).whereInQuery('id', mine).get();
```

### The owner scope

`ownedBy(column, value)` restricts every read, count, page, update and delete to one owner. See [Ownership scopes](./models#ownership-scopes).

::: info Builder extras
`where(fn)`, `orWhere(fn)`, `whereInQuery`, `ownedBy`, `withHidden`, `with`, `withTrashed`, `onlyTrashed`, `restore` and `forceDelete` live on the `Builder` class that `Model.query(db)` returns. They aren't on the frozen `QueryBuilder` type that `db.table()` is declared to return yet.
:::

## Ordering and limits

```ts
db.table('posts').orderBy('created_at', 'desc').limit(10).offset(20).get();
```

`orderBy(column, direction = 'asc')` accepts only `'asc'` or `'desc'`. `limit` and `offset` also apply to `update` and `delete`, which then touch only those rows:

```ts
await db.table('jobs').where('done', true).orderBy('id').limit(100).delete();
```

## Pagination

`paginate(page, perPage = 15)` runs a `count()` and a page query, and returns the same shape as the response envelope:

```ts
const page = await Post.query(db).where('published', true).orderBy('id', 'desc').paginate(2, 20);
// {
//   data: [ … ],
//   meta: { page: 2, perPage: 20, total: 135, lastPage: 7 }
// }
return respond(page.data, 200, { meta: page.meta });
```

`page` is 1-based, and invalid input falls back to 1. `perPage` is clamped to 1..100 (`MAX_PER_PAGE`; the default is `DEFAULT_PER_PAGE`, 15), so a client can't ask for a million rows.

## Raw SQL

When the builder isn't enough, use the `Database` methods directly. Values still go as parameters:

```ts
const rows = await db.select<{ day: string; total: number }>(
  'SELECT date(created_at) AS day, SUM(total) AS total FROM orders WHERE user_id = ? GROUP BY day',
  [user.id],
);
const one = await db.first('SELECT * FROM posts WHERE slug = ?', [slug]);
const { changes, lastRowId } = await db.execute('UPDATE posts SET views = views + 1 WHERE id = ?', [id]);
```

Parameters are `Primitive` values: `string`, `number`, `boolean` or `null`. Booleans bind as `1` and `0`. Objects, `undefined`, `NaN` and `Infinity` are refused.

::: danger Never interpolate
`db.select(\`… WHERE email = '${email}'\`)` is SQL injection. Put values in `params`. Never build an identifier from input either: if a column name must vary, pick it from a fixed list.
:::

## Transactions/batches

D1 has no interactive transactions. Its transaction primitive is the **batch**: a list of statements that commit together or not at all.

```ts
await db.batch([
  { sql: 'UPDATE accounts SET balance = balance - ? WHERE id = ?', params: [500, from] },
  { sql: 'UPDATE accounts SET balance = balance + ? WHERE id = ?', params: [500, to] },
  { sql: 'INSERT INTO transfers (from_id, to_id, amount) VALUES (?, ?, ?)', params: [from, to, 500] },
]);
```

If any statement fails, none of them is applied. A batch can't read a result and decide what to run next, so write conditions into the SQL itself (`UPDATE … WHERE balance >= ?`) and check `changes` afterwards. Migrations, `belongsToMany().sync()` and the password reset all use batches for the same reason.
