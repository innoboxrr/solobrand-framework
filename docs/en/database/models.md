---
title: Models
outline: deep
---

# Models

A model is a class with static metadata, in the style of Laravel's Eloquent: the table, which attributes may be mass assigned, which are never serialized, how columns are cast, and its relationships. `Model.query(db)` gives you the [query builder](./queries) with all of that applied.

If you describe a model in `app.json`, `sb generate` writes its model class for you (see [The generator](../generator)). This page explains what that class does and how to write one by hand.

## Defining models

```ts
import { Model, type Cast } from '@solobrand/db';

export type PostAttrs = {
  readonly id: number;
  readonly user_id: number;
  readonly title: string;
  readonly body: string | null;
  readonly price: number;            // money: integer minor units
  readonly published: boolean;
  readonly published_at: Date | null;
  readonly meta: Record<string, unknown> | null;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly deleted_at: Date | null;
};

export class Post extends Model<PostAttrs> {
  static override table = 'posts';
  static override fillable: readonly string[] = ['title', 'body', 'price', 'published', 'published_at', 'meta'];
  static override hidden: readonly string[] = ['internal_note'];
  static override casts: Readonly<Record<string, Cast>> = {
    price: 'money',
    published: 'boolean',
    published_at: 'datetime',
    meta: 'json',
  };
  static override softDeletes = true;
}
```

| Static | Default | Meaning |
|---|---|---|
| `table` | — (required) | the table name |
| `primaryKey` | `'id'` | |
| `fillable` | `[]` | the **mass-assignment allowlist**. Any other key is dropped, never written. |
| `hidden` | `[]` | never serialized (`password_hash`, tokens, internal notes) |
| `casts` | `{}` | column → cast (see below) |
| `timestamps` | `true` | manage `created_at` and `updated_at` |
| `softDeletes` | `false` | `delete()` stamps `deleted_at` instead of removing the row |
| `relations` | `{}` | declared relationships, for eager loading |

### Casts

A cast converts a value on its way into the column and back out:

| Cast | In the database | In your code | Refused on write |
|---|---|---|---|
| `integer` | `INTEGER` | `number` | non-integers, unsafe integers |
| `boolean` | `0` / `1` | `boolean` | anything but `true`, `false`, `1`, `0` |
| `datetime` | UTC ISO 8601 text | `Date` | invalid dates |
| `json` | JSON text | the parsed value | values `JSON.stringify` can't encode |
| `money` | `INTEGER` (minor units) | `number` | anything but a safe integer `number`: `12.5`, `'1250'`, `NaN` |
| `string` | `TEXT` | `string` | objects |

A refused value throws `AppError('validation_failed')` naming the column, with the key `db.errors.cast_invalid` (or `db.errors.money_not_integer`). When a stored value can't be decoded, it's returned as stored rather than lost.

### Timestamps

`created_at`, `updated_at` and `deleted_at` are UTC ISO strings in the database and `Date`s in your code. They are **never mass-assignable**. `create()` stamps both timestamps, and `update()` through a model query touches `updated_at`. To use a fixed clock (in tests, for instance) and to see dropped attributes during development, configure models once at boot:

```ts
import { configureModels } from '@solobrand/db';

configureModels({ logger: app.logger, dev: env.APP_ENV === 'development', now: () => app.clock.now() });
```

Also merge `dbMessages` (es and en) into your translator.

## Reading

```ts
const post = await Post.find(db, 7);            // Post | null
const same = await Post.findOrFail(db, 7);      // or AppError('not_found')
const rows = await Post.query<PostAttrs>(db).where('published', true).orderBy('id', 'desc').get();
const page = await Post.query<PostAttrs>(db).paginate(1);
```

`find` and `findOrFail` return **instances**. `Post.query(db)` returns **rows**: plain objects with casts applied and hidden columns removed. Wrap rows as instances with `hydrate` and `hydrateMany` when you need instance methods:

```ts
const posts = Post.hydrateMany(db, rows);
```

An instance gives you `getKey()`, `refresh()`, `trashed()` and `toJSON()`. `toJSON()` serializes the attributes without the `hidden` ones, with dates as ISO strings.

### Soft deletes

On a model with `softDeletes = true`, trashed rows don't exist for ordinary queries. Lift the scope when you need them:

```ts
await Post.query(db).withTrashed().get();     // all rows
await Post.query(db).onlyTrashed().get();     // only trashed ones
await Post.query(db).onlyTrashed().where('id', 7).restore();
await Post.query(db).where('id', 7).forceDelete();   // really remove it
```

## Creating and updating

```ts
const post = await Post.create(db, input);       // only `fillable` keys are written
await post.update({ title: 'New title' });       // fillable again; touches updated_at; reloads
await post.delete();                             // soft delete when softDeletes, else removes the row
await post.restore();
await post.forceDelete();
```

`create` and the instance's `update` honor `fillable`. A key outside the list (`id`, `user_id`, `is_admin`, a timestamp) is dropped. With `configureModels({ dev: true, logger })`, each drop is reported through `logger.warn('db.mass_assignment.discarded')`, so you notice it during development.

::: warning Builder writes bypass `fillable`
`Post.query(db).insert(values)` and `.update(values)` write exactly what you pass, with casts applied but no allowlist. Never pass request input to them unfiltered. In a FormRequest, `input` already holds only the validated fields. Generated code also `pick`s them through `Model.fillable`.
:::

## Hidden attributes

`hidden` columns never leave the model:

- Rows from `Model.query(db)`, and from the `hasMany` and `belongsToMany` relationship queries, come back **without** the hidden columns.
- Instances (`find`, `create`, eager-loaded relations) keep the attributes for your code, and leave them out of `toJSON()`, and therefore out of `JSON.stringify` and every response.

Internal code that really needs a hidden column on a query can opt in with `withHidden()`. Never serialize those rows:

```ts
const row = await User.query(db).withHidden().where('email', email).first(); // has password_hash
```

`db.table()` doesn't know about models, so it hides nothing.

## Ownership scopes

Most rows in a SoloBrand app belong to a user. `ownedBy(column, value)` adds the owner condition to a model query **outside** every condition you add, the same way the soft-delete scope works:

```ts
const mine = Post.query<PostAttrs>(db).ownedBy('user_id', ctx.user!.id);

await mine.where('status', 'draft').orWhere('status', '=', 'review').get();
// WHERE ("status" = ? OR "status" = ?) AND "user_id" = ? AND "deleted_at" IS NULL
await mine.where('id', id).update({ title: 'x' });   // can't touch another user's row
```

Nothing lifts it: not `orWhere`, groups, or `withTrashed()`. It applies to reads, counts, pages, updates and deletes alike. A `null` owner is refused with `AppError('internal')` rather than silently matching nothing.

Use it together with a policy. Generated code does both: the policy answers 404 for someone else's row, and the query is filtered by the owner column as well (see [Authorization](../authorization)).

## Relationships

### Querying through an instance

```ts
const author = await post.belongsTo(User);        // post.user_id → users.id; User | null
const comments = await post.hasMany(Comment).where('approved', true).get(); // rows
const tags = post.belongsToMany(Tag);             // a builder over the related rows
```

The default keys come from the class names: `belongsTo(User)` reads `user_id`, `hasMany(Comment)` filters `comments.post_id`, and `belongsToMany(Tag)` uses a `post_tag` pivot (both names in snake_case, sorted, joined by `_`) with `post_id` and `tag_id`. Pass other names when yours differ:

```ts
await post.belongsTo(User, 'author_id', 'id');
post.hasMany(Comment, 'article_id', 'id');
post.belongsToMany(Tag, { table: 'taggings', foreignPivotKey: 'post_id', relatedPivotKey: 'tag_id' });
```

::: warning Minified class names
Default keys are derived from `Class.name`. If your bundler minifies class names, pass the keys explicitly.
:::

### Many-to-many

`belongsToMany` returns a `BelongsToManyBuilder`, which is a full query builder plus the pivot operations:

```ts
const tags = post.belongsToMany(Tag);
await tags.where('name', 'like', 'a%').get();
await tags.attach([1, 2]);           // skips links that already exist
await tags.detach(2);                // detach() with no ids unlinks all
await tags.sync([2, 3]);             // → { attached: [3], detached: [1] }, in one D1 batch
await tags.relatedIds();
```

### Eager loading

Declare relationships in `static relations` to load them with the parent, one query per relation level instead of one per row:

```ts
import { Model, belongsTo, belongsToMany, hasMany } from '@solobrand/db';

class Post extends Model {
  static override table = 'posts';
  static override relations = {
    author: belongsTo(() => User, { foreignKey: 'user_id' }),
    comments: hasMany(() => Comment),
    tags: belongsToMany(() => Tag),
  };
}

const page = await Post.query(db).with('author', 'tags', 'comments.author').paginate(1);
page.data[0].author;   // a User instance (or null); hasMany and belongsToMany give arrays

await post.load('tags');   // on one instance
```

The relation is given lazily (`() => User`), so two models can point at each other. Dotted names load nested relations. `with` works on `get`, `first`, `firstOrFail` and `paginate`. Keys are sent in chunks of 90, below D1's limit of 100 bound parameters. Loaded values are model instances, so their own `hidden` applies when the parent is serialized. An unknown relation name (prototype keys included) throws before any query runs.

### Not in this version

`hasOne`, polymorphic relations, extra pivot columns, constrained eager loads (`with({ tags: q => … })`), `increment` and chunked iteration aren't available yet. A relation named like a column overwrites that attribute when loaded, so name them apart. `refresh()` drops loaded relations; call `load()` again.
