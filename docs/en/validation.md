---
title: FormRequests and validation
outline: deep
---

# FormRequests and validation

In SoloBrand a route points at a **FormRequest** class rather than a controller. Like a Laravel form request, it has `rules`, `authorize` and `handle`, and it runs them in a fixed order on every request. You never validate by hand, and no field without a rule reaches your code.

The rules come from `@solobrand/validation` and read like Laravel's: `'required|email|max:255'`.

## FormRequests

```ts
import { FormRequest, type HttpContext } from '@solobrand/http';
import type { RuleSet } from '@solobrand/validation';

export class StorePostRequest extends FormRequest {
  override readonly status = 201;

  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null;
  }

  override rules(): RuleSet {
    return {
      title: 'required|string|max:120',
      body: 'nullable|string',
      published: 'boolean',
    };
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    // `input` holds title, body and published only, already cast.
    return { id: 1, ...input };
  }
}
```

Point a route at the class (see [Routing](./routing)):

```ts
router.post('/api/posts', StorePostRequest).name('posts.store');
```

### The pipeline

For each request the kernel runs:

1. **`authorize(ctx)`**. If it doesn't return exactly `true`, the request ends in `403 forbidden`.
2. **The body is parsed once.** JSON, `application/x-www-form-urlencoded` or `multipart/form-data`, up to the kernel's `maxBody` (1 MiB by default; beyond it you get `413 payload_too_large`). If `rules` returns `{}`, the body isn't read and `input` is empty.
3. **Validation.** The query string and the body are merged (the body wins, like Laravel's `all()`) and validated against `rules(ctx)`. If anything fails you get `422 validation_failed`.
4. **`handle(ctx, input)`**. `input` is frozen and holds **only the fields that have rules**, with their cast values.

`rules` and `authorize` may be `async`, and both receive the `HttpContext`, so rules can depend on the request (for example, a `unique` rule that ignores the current user's row).

### What `handle` returns

- **Plain data** is wrapped in the envelope `{ "data": … }` and sent with the request's `status` (200 by default). Set `status = 201` for store actions. With `status = 204`, the body is empty.
- **A `Response`** passes through untouched.
- **A thrown `AppError`** is rendered as an error response. See [Responses and errors](./responses).

## Authorize

`authorize` is the gatekeeper of the request, and **it is closed by default**: the base class returns `false`. A FormRequest that forgets to override it answers 403 to everyone. Only a literal `true` lets the request through. A truthy value such as `1` or `'yes'` is still a 403.

```ts
override authorize(ctx: HttpContext): boolean {
  return ctx.user !== null && ctx.user.emailVerifiedAt !== null;
}
```

For policy checks, use `authorizeWith` from `@solobrand/auth`. With `{ hide: true }`, a denial answers 404 instead of 403, so the row's existence doesn't leak:

```ts
import { authorizeWith } from '@solobrand/auth';

override authorize(ctx: HttpContext) {
  return authorizeWith(null, 'update', (c) => loadPost(c), { hide: true })(ctx);
}
```

See [Authorization](./authorization).

::: tip Authorize runs before validation
Unlike Laravel, `authorize` runs before validation, and it never sees the input. If validation ran first, an unauthorized caller could probe your `unique` rules to learn which e-mails exist.
:::

## Rules

A field's rules are either a **pipe string** or a **list** that mixes strings and `Rule` objects:

```ts
override rules(): RuleSet {
  return {
    title: 'required|string|max:120',
    email: ['required', 'email', unique('users', 'email')],
    code: ['required', 'regex:/^(A|B)-\\d+$/'],
  };
}
```

In a list, each string is **one** rule, so a `regex` may contain `|`. In a pipe string, `|` always separates rules. Arguments follow a colon and are separated by commas (`between:1,10`, `in:draft,published`). `regex` keeps everything after the colon as its pattern.

### Stopping at the first failure

A field **stops at its first failing rule**, so `unique` never queries for a value that isn't even an e-mail. Every field that fails is reported, each with its first error.

### Presence

`required`, `nullable` and `sometimes` decide whether the other rules run. They apply wherever they appear in the field's rules.

| Input | No presence rule | `required` | `nullable` | `sometimes` |
|---|---|---|---|---|
| Key missing (or `undefined`) | skipped, left out of `input` | fails `validation.required` | skipped | always skipped, even with `required` |
| `null` | the rules run | fails | passes as `null`, other rules skipped | the rules run |
| `''` or whitespace only | the rules run (`''` passes `string`, fails `email`) | fails | passes as `null` | the rules run |
| `[]` | the rules run | fails | the rules run | the rules run |

```ts
{
  nickname: 'nullable|string|max:30',       // '' and null are stored as null
  phone: 'sometimes|required|phone_e164',   // optional, but never empty when sent (PATCH)
}
```

### Casts

Some rules change the value that ends up in `input`:

| Rule | Accepts | Becomes |
|---|---|---|
| `integer` | safe integers, or strings of up to 16 digits with an optional sign | `number` |
| `numeric` | finite numbers, or numeric strings (≤ 64 characters, exponent allowed) | `number` |
| `money` | the same as `integer` | `number` (integer minor units) |
| `boolean` | `true`, `false`, `1`, `0`, `'1'`, `'0'`, `'true'`, `'false'` | `boolean` |

So `?page=3` arrives in `handle` as the number `3` when its rule is `integer`.

### Mass assignment and hostile input

- Only fields with rules reach `input`. Unknown keys never pass through.
- Input keys are read as **own** properties only. `constructor`, `toString` and `__proto__` are never present by inheritance, and the results are built with `defineProperty`, so no key can change a prototype.
- A body that isn't an object (an array, a string, `null`) has no fields.
- Nested and wildcard fields (`address.city`, `items.*`) aren't supported in this version. Conditional rules (`required_if`, `required_with`), `file` and `image` rules, and quoted `in:` values containing commas aren't supported either.

### Custom rules

A rule is any object with a `name` and a `validate(value, field, ctx)` method. The method may be async, and it may transform the value by returning `{ ok: true, value }`:

```ts
import type { Rule } from '@solobrand/validation';

const slug: Rule = {
  name: 'slug',
  validate(value) {
    return typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
      ? { ok: true, value: value.toLowerCase() }
      : { ok: false, messageKey: 'validation.slug' };
  },
};

override rules(): RuleSet {
  return { handle: ['required', 'string', slug] };
}
```

`ctx.data` is the whole input and `ctx.lookup` is the database runner (see [unique](#unique)).

To use a rule in pipe strings, register a factory with `extend` on the validator the kernel uses (the one bound at `validationTokens.validator`):

```ts
validator.extend('slug', (args) => slug); // now 'required|slug' works
```

Names must be lowercase identifiers (`^[a-z][a-z0-9_]*$`), and built-ins can't be overridden. An extension belongs only to the validator it was registered on. Add your rule's message key to `lang/es.json` and `lang/en.json`.

### Bad rules are bugs

An unknown rule name, `max:abc`, `between:10,1`, an invalid regex or a table name containing `;` throws `AppError('internal')` (`validation.unknown_rule` or `validation.bad_rule`). These are bugs in your code, so they are never reported to the user as field errors.

## Available rules

Each rule below lists the translation key it fails with and that key's parameters. Every format rule caps the input length before matching and uses linear-time patterns, so an oversized or ReDoS-shaped value can't stall a Worker.

### required

The field must be present and not `null`, a blank string or an empty array. Key: `validation.required`.

### nullable

`null` and blank strings pass as `null`, and the field's other rules are skipped.

### sometimes

The field is validated only when it is present, even if it is also `required`.

### bail

Accepted for Laravel compatibility. It does nothing, because every field already stops at its first failure.

### string

The value must be a string. Key: `validation.string`.

### integer

The value must be a safe integer, or a string of up to 16 digits with an optional sign. The value is cast to a number. Key: `validation.integer`.

### numeric

The value must be a finite number, or a numeric string of at most 64 characters (exponent allowed). The value is cast to a number. Key: `validation.numeric`.

### boolean

The value must be `true`, `false`, `1`, `0`, `'1'`, `'0'`, `'true'` or `'false'`. The value is cast to a boolean. Key: `validation.boolean`.

### array

The value must be a JSON array. Key: `validation.array`.

### email

The value must be a plain address of at most 254 characters, with a local part of at most 64 characters (no leading, trailing or double dots) and a domain with at least one dot. Key: `validation.email`.

### url

The value must be an absolute **`http:` or `https:`** URL with a host, at most 2048 characters long and without whitespace. `javascript:` and `data:` fail. Key: `validation.url`.

### uuid

The value must be `8-4-4-4-12` hexadecimal, any version. Key: `validation.uuid`.

### date

The value must be `YYYY-MM-DD` and a real calendar day, so `2026-02-30` fails. Key: `validation.date`.

### datetime

The value must be ISO 8601: `YYYY-MM-DD`, `T` or a space, `HH:MM[:SS[.fraction]]`, and optionally `Z` or `±HH:MM`. At most 40 characters. Key: `validation.datetime`.

### min:n

The value must be at least `n`. What is measured depends on the field:

- if the field also has `integer`, `numeric` or `money` (in any order), the **value**;
- for arrays, the **number of items**;
- for strings, the **code points**, so an emoji counts as one character.

Keys: `validation.min.numeric`, `validation.min.array` or `validation.min.string`, with `{min}`.

### max:n

The value must be at most `n`, measured as for `min`. Keys: `validation.max.numeric` / `.array` / `.string`, with `{max}`.

### between:a,b

The value must be between `a` and `b` inclusive, measured as for `min`. Keys: `validation.between.numeric` / `.array` / `.string`, with `{min, max}`.

### in:a,b

The value, compared as text, must be one of the values. For an array, every item must be one of them, and the array can't be empty. Key: `validation.in`.

```ts
{ status: 'required|in:draft,published' }
```

### not_in:a,b

The value must be none of the values. For an array, no item may be one of them. Key: `validation.not_in`.

### regex:pattern

The pattern must match. Write it bare (`regex:^[a-z]+$`) or as `/body/flags`. Only the `i`, `m`, `s`, `u` and `v` flags are allowed. Use the list form when the pattern contains `|`. Key: `validation.regex`.

### confirmed

A `<field>_confirmation` key must be present and equal to the field, so `password` needs `password_confirmation`. The raw input is compared, before casts. Key: `validation.confirmed`.

### same:field

The other field must be present and equal to this one. Key: `validation.same`, with `{other}`.

### different:field

The other field must be present and different from this one. Key: `validation.different`, with `{other}`.

### alpha

The value must contain only letters, in any script, with combining marks. Key: `validation.alpha`.

### alpha_num

The value must contain only letters and digits. Key: `validation.alpha_num`.

### alpha_dash

The value must contain only letters, digits, `-` and `_`. Key: `validation.alpha_dash`.

### starts_with:a,b

The value must start with one of the values. Key: `validation.starts_with`, with `{values}`.

### ends_with:a,b

The value must end with one of the values. Key: `validation.ends_with`, with `{values}`.

`alpha`, `alpha_num`, `alpha_dash`, `regex`, `starts_with` and `ends_with` also accept finite numbers, compared as text.

### unique

`unique:table,column[,ignoreId[,idColumn]]` passes when no row in `table` has this value in `column`. Key: `validation.unique`.

For updates, ignore the current row. The object form is the convenient one when the id comes from the request:

```ts
import { unique } from '@solobrand/validation';

override rules(ctx: HttpContext): RuleSet {
  return { email: ['required', 'email', unique('users', 'email', { ignore: ctx.user!.id })] };
}
```

`UniqueOptions` has `ignore` (the id to skip) and `idColumn` (default `id`). In the string form, an empty or `NULL` third argument means "ignore nothing".

The query is `SELECT COUNT(*) FROM "t" WHERE "c" = ?`, with the value as a bound parameter. Table and column names must match `^[A-Za-z_][A-Za-z0-9_]{0,63}$`, or the rule throws when it is defined. A non-scalar value fails without a query.

`unique` and `exists` run their query through `ctx.lookup`, a function `(sql, params) => Promise<number>` that returns the count. If no `lookup` is given, the rule throws `AppError('internal', 'validation.lookup_unavailable')`.

::: warning A lookup inside FormRequests
The kernel calls the bound validator without a `lookup`, and the app template doesn't bind one that supplies it yet. Until it does, a `unique` or `exists` rule in a FormRequest answers 500. You can bind a validator that injects a D1 lookup in a provider's `register()`:

```ts
import { createValidator, validationTokens, type Validator } from '@solobrand/validation';
import { dbTokens, type Primitive } from '@solobrand/db';

app.singleton(validationTokens.validator, (c): Validator => {
  const inner = createValidator();
  const lookup = async (sql: string, params: readonly unknown[]) => {
    const row = await c.make(dbTokens.database).first(sql, params as readonly Primitive[]);
    return Number(Object.values(row ?? {})[0] ?? 0);
  };
  return {
    extend: (name, factory) => inner.extend(name, factory),
    validate: (input, rules, ctx) => inner.validate(input, rules, { lookup, ...ctx }),
  };
});
```

Generated FormRequests don't need this. They check foreign keys with their own `ownedBy(...)` rule (see [The generator](./generator)).
:::

### exists

`exists:table,column` passes when a row has this value. For an array, **every distinct value** must have a row (at most 100 values). The query is `SELECT COUNT(DISTINCT "c") FROM "t" WHERE "c" IN (?, …)`, so duplicate rows can't hide a missing value. Key: `validation.exists`.

```ts
import { exists } from '@solobrand/validation';

{ tag_ids: ['array', exists('tags', 'id')] }
```

### money

The value must be an integer amount in minor units (cents), so `12.5` fails. The value is cast to a number, and `min`, `max` and `between` compare it as a number. See [Money](./database/money). Key: `validation.money`.

### phone_e164

The value must be in international format: `+` followed by 2 to 15 digits, the first of which isn't `0`. Key: `validation.phone_e164`.

### json

The value must be a **string** holding valid JSON. Key: `validation.json`.

## Error messages

A failed validation is an `AppError` with code `validation_failed` (HTTP 422) and an `errors` map from field to message keys. The keys don't contain sentences, and parameters travel inside them, query-string style:

```json
{
  "title": ["validation.max.string?max=120"],
  "password": ["validation.confirmed"]
}
```

Before responding, the kernel translates each key with the request's locale (`Accept-Language`, `es` or `en`), so the client receives sentences. See [Responses and errors](./responses#error-rendering) for the body.

`@solobrand/validation` exports the helpers for this format:

```ts
import { formatMessageKey, parseMessageKey, translateErrors } from '@solobrand/validation';

formatMessageKey('validation.max.string', { max: 255 }); // 'validation.max.string?max=255'
parseMessageKey('validation.between.numeric?min=1&max=10');
// { key: 'validation.between.numeric', params: { min: 1, max: 10 } }
translateErrors(errors, (key, params) => app.i18n.t(key, params)); // field → translated texts
```

The default texts for every key, in Spanish and English, are exported as `messages` (and as `es` and `en`). The kernel adds them only where your app has no translation of its own, so to change a message, define its key in `lang/en.json` and `lang/es.json`:

```json
{ "validation.required": "Please fill in this field." }
```

## Validating outside a request

You can call the validator directly, in a service, a queue consumer or a test. `validate` returns a `Result<Validated>`. It never throws for bad input, only for bugs in your rules.

```ts
import { createValidator, unique } from '@solobrand/validation';

const v = createValidator();
const r = await v.validate(body, {
  name: 'required|string|max:120',
  email: ['required', 'email', unique('users', 'email')],
  age: 'nullable|integer|between:13,120',
  password: 'required|string|min:8|confirmed',
}, { lookup: (sql, params) => countRows(sql, params) });

if (!r.ok) return r;  // AppError('validation_failed'), 422, errors: field → keys
r.value.data;         // name, email, age, password: never any other key
```

The third argument is a partial `ValidationContext`: `lookup` for `unique` and `exists`, and `data` if the cross-field rules (`confirmed`, `same`, `different`) should see a different object than the input. To share one validator (and its extensions) with the kernel, bind it at `validationTokens.validator` and resolve it from the container. `make` throws when nothing is bound, so check first:

```ts
import { createValidator, validationTokens } from '@solobrand/validation';

const validator = app.has(validationTokens.validator) ? app.make(validationTokens.validator) : createValidator();
```
