---
title: Known pitfalls
outline: deep
---

# Known pitfalls

Things that bite people coming from Laravel (or from Node) to a SoloBrand app on Cloudflare Workers. Each entry says what happens, why, and what to do. The ones that come from a red-team finding carry its id (`SEC-nnn`, see `security/FINDINGS.md`).

## Workers is not Node

Your app's code — and the runtime packages `core`, `validation`, `http`, `db`, `auth`, `storage` and `platform` — runs on the Workers runtime. There is no `node:fs`, `node:path`, `Buffer` or `process`, and a native dependency cannot load.

- Variables and secrets arrive in `env` (the object the Worker receives), exposed by the app as `app.env`. Never `process.env`.
- Cryptography: `crypto.subtle` and `crypto.getRandomValues`, not `node:crypto`.
- Bytes: `Uint8Array`, `TextEncoder` / `TextDecoder`, `btoa` / `atob`, not `Buffer`.

```ts
// ✗ breaks when deployed
const key = process.env.APP_KEY;

// ✓
const key = String(app.env.APP_KEY ?? '');
```

`cli`, `mcp` and `generator` run in Node and may use all of that: the rule is for what gets deployed.

### D1 accepts at most 100 bound parameters

A single D1 statement takes at most 100 parameters. Eager loading chunks its keys at 90 for you; your own lists (`where('id', 'in', ids)`) are not chunked, so keep them well under the limit or split them yourself.

### Bundling can rename your classes

Default relation keys come from class names: `belongsTo(() => Customer)` guesses `customer_id`. If your bundler minifies class names, the guess breaks. Pass the keys explicitly (`{ foreignKey, ownerKey }`, `{ foreignKey, localKey }`, or the pivot options of `belongsToMany`) in code that will be minified.

## PBKDF2 is capped at 100 000 iterations

Workers refuses PBKDF2 above 100 000 iterations (`deriveBits` throws). That is why `auth.passwords.iterations` defaults to `100_000` and the hasher **refuses a higher value at boot**: do not raise it "for more security", or every login would fail in production. The `pbkdf2_sha256$it$salt$hash` format and `needsRehash` let the number go up the day the platform allows it; old hashes are re-hashed on login.

## `orWhere` binds to the condition before it

In Laravel, `where(A)->where(B)->orWhere(C)` is `(A AND B) OR C`. In SoloBrand's query builder, `orWhere` ORs **only with the condition right before it**:

```ts
// A AND (B OR C)
Post.query(db).where('published', true).where('title', 'like', '%a%').orWhere('body', 'like', '%a%');
```

When you filter by owner and add a search with `orWhere`, group the search with `where(fn)` and apply the owner with `ownedBy(...)`, which is ANDed **outside** every group: no `orWhere` can escape the owner (SEC-004, fixed).

```ts
Post.query(db)
  .ownedBy('user_id', user.id)
  .where((q) => q.where('title', 'like', term).orWhere('body', 'like', term));
```

`where(fn)`, `orWhere(fn)`, `ownedBy` and `withHidden` live on `Builder`, which `Model.query()` returns; the frozen `QueryBuilder` type that `db.table()` returns does not declare them yet (proposed in `CONTRACT-CHANGES.md`). For users' data, query through the model. See [Queries](./database/queries).

### Route parameters are URI-decoded

`GET /files/..%2F..%2Fusers%2F2%2Fx` hands the route `key = "../../users/2/x"`. Never build a storage key, a path or SQL from a parameter because the route pattern looks safe: constrain it (`:id(\d+)`) or validate it first.

## `hidden` columns and `withHidden()`

A model's `hidden` columns (`password_hash`, for instance) are removed from **every** read through `Model.query()` — `get`, `first`, `paginate`, and the `hasMany` / `belongsToMany` queries — and from serialization (SEC-005, fixed). `withHidden()` keeps them for internal code: never use it in a query whose result goes into a response. `db.table()` knows no model and hides nothing. See [Models](./database/models).

### A relation named like a column overwrites it

Loading a relation whose name equals a column replaces that attribute. Name relations apart from columns (`customer`, not `customer_id`). And `refresh()` drops loaded relations: call `load()` again.

## Money is not a `number` with decimals

`0.1 + 0.2 !== 0.3`. Store amounts as **integers in minor units** (cents) and format only for display. The `money` cast and rule refuse `12.5`, `'1250'`, `NaN` and unsafe integers, and there is no float or decimal money column. In `app.json` the field type is `money`. See [Money](./database/money).

## Editing outside a hueco

What the generator writes is regenerated. Your code goes **inside** a hueco:

```ts
// @hueco store.handle
// …your code…
// @fin-hueco
```

- A change outside a hueco in a generated file is caught by `sb guard`, and it is **not** lost silently: `sb generate` (and `sb upgrade`, and the MCP `generate` tool) refuses to overwrite a file whose skeleton no longer matches the manifest, and writes nothing. Move the change into a hueco, or run `sb generate --force`, which first keeps the whole file in `.solobrand/orphans/<path>/__file__.txt` (AUD-41). `sb fix` does the same as `--force`.
- Code inside a hueco is **trusted code**: it runs with the request's full power, and a hueco could still reassign the query it is given. `sb guard` / `sb verify` flag the obvious escapes — a hueco with unbalanced braces (it closes the method around it) or one that reaches the class (`prototype`, `__proto__`, `setPrototypeOf`, `static { … }`) — and the owner scope and soft-delete filter of `index` live in the skeleton, outside the hueco, where `guard` sees them (AUD-42). The real boundary is the generated owner tests: run `sb test`, which proves another user gets 404 and sees none of your rows.
- A hueco that no longer exists in the new version of the file is not deleted: it lands in `.solobrand/orphans` for you to move by hand.
- Files that are only yours (providers, `app/routes/api.ts`, `config/`, `web/src/App.tsx`) are never overwritten.

Run `sb verify && sb guard` before every commit. See [The generator and app.json](./generator).

### What the generated code does not do yet

- `update` does not re-check a field's `unique` rule; the database index still holds, so a duplicate comes back as `409 conflict`, not a 422 on the field.
- A token missing an action's scope gets **404**, not 403, on `show`, `update` and `destroy`, because the row check hides every refusal.
- `?q` searches the first `searchable` field only.

## Configuration fails at boot, not halfway

Every configuration section is validated **once**, in `app.boot()`. An invalid value stops the boot naming the exact path (`errors.config.invalid?path=…`), never in the middle of a request. Two consequences:

- `config.get('a.b')` **throws** when the path does not exist (`errors.config.missing`); ask `config.has('a.b')` first.
- Registering a provider after `boot()` throws `invalid_state`: register them all in `bootstrap/app.ts`. A boot that failed stays failed on every later call.

The same "fail loudly" rule applies elsewhere: an unknown middleware or limiter, or a route with a limit but no `throttle` middleware, makes every request a logged 500 instead of routing anything unguarded; and `unique` / `exists` rules without a database lookup fail with a 500 instead of passing (see [Recipes](./recipes)). See [Configuration](./configuration) and [Container and providers](./container).

### `authorize()` is closed by default, and runs first

A `FormRequest` that does not override `authorize()` answers **403** to everyone, and it must return exactly `true`: a truthy value (`1`, an object) is a refusal too. The kernel authorizes **before** it parses and validates the body, so `authorize(ctx)` never sees the input — load the record from `ctx.params`, not from the body. See [FormRequests and validation](./validation).

## The CSRF token travels in a header

Requests that carry the session cookie and change something (`POST`, `PUT`, `PATCH`, `DELETE`) need the CSRF token. It is delivered in the `X-CSRF-Token` **response header** of the login and of `GET /auth/csrf`, and sent back in the `X-CSRF-Token` request header. Without it, the answer is `419 csrf_mismatch`. A request with `Authorization: Bearer` is judged **only** by its API token and needs no CSRF token. The test client already does all of this for you, and the React kit's API client is built to (see [Frontend](./frontend)). See [Security](./security).

### A stale cookie on the login form

The CSRF check treats any request with a `Cookie` header as cookie-authenticated. A browser whose session expired still sends the dead cookie, so a POST to the login form can get a 419. The framework clears a dead cookie on the first response that sees it: load a page (or `GET /auth/csrf`) before posting the form.

## No origins, no CORS

With `cors.origins` empty the app is same-origin: the `cors` middleware is not even mounted. That is the safe default. If your frontend lives on another domain, add its exact origin in `config/cors.ts`. `config/cors.ts` does not accept `'*'` (and the `cors` middleware accepts it only without `credentials`); there are no patterns or suffixes: write every origin whole. See the recipe [Opening the API to your frontend on another domain](./recipes#opening-the-api-to-your-frontend-on-another-domain).

### Reset and verification links in production

`wrangler.jsonc` sends `/auth/reset-password` and `/auth/verify-email` to the SPA, because the account e-mails link to those frontend pages, and `sb build` deploys that same `run_worker_first` list. Keep both exclusions if you edit it: `sb build` refuses a list that drops them. `"/*"` alone already covers `/api/*` and `/auth/*`: do not list them next to it (wrangler 4.169+ rejects the redundant entries; `sb build` drops them from the bundle). Those two paths are pages only: no API route may live on them (a POST there goes to the assets and answers `405`; that is why the reset API is `POST /auth/password/reset`). The other mails link to `/login` and `/forgot-password`, outside `/auth/*`.

## Messages are keys, not sentences

Every text a person reads is a translation key with a version in `lang/es.json` and in `lang/en.json`. An `AppError` carries a `messageKey`, never a sentence. Validation errors carry their parameters inside the key, query-string style:

```json
{ "errors": { "title": ["validation.max.string?max=255"] } }
```

Use `parseMessageKey` / `translateErrors` from `@solobrand/validation` to render them; do not split them by hand. See [Responses and errors](./responses).

## The example `APP_KEY`

`APP_KEY` signs your file URLs, so a guessable key lets anyone mint URLs for other users' files. The example is safe by construction (SEC-012, fixed): `.dev.vars.example` holds `APP_KEY=CHANGE_ME`, and the app refuses any key that is not the base64url (or base64) encoding of at least 32 random bytes — at least 43 characters, at least 16 distinct ones, and no placeholder word such as `change`, `example`, `secret`, `your` or `todo`. A weak key stops the storage binding with `app.errors.app_key_missing` instead of signing anything.

Generate a real key for every environment, and set it as a secret:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

```bash
npx wrangler secret put APP_KEY
```

On SoloBrand, put it in the app's settings. `sb new` and `sb dev` are meant to write a random one into `.dev.vars` for you; until those commands land, generate it by hand.

## Never `SOLOBRAND_TESTING` in a deployment

The tests' `actingAs()` works through two headers (`X-SoloBrand-Test-Principal`, `X-SoloBrand-Test-Key`) that the guards read **only** when `SOLOBRAND_TESTING` is exactly `'1'` and `SOLOBRAND_TEST_KEY` looks like a generated key (SEC-013, fixed): 64 hex or at least 43 base64url characters, at least 8 distinct characters, no repeating pattern, no placeholder word such as `changeme`, `password` or `secret`. The header is compared in constant time. A typed key like `aaaa…` leaves the hook off, and at boot the kernel logs a warning (`http.test_hook_enabled`, never the key) when the flag is on outside localhost, loopback or a `.test` origin, or with a key the hook refuses.

Even so: if both variables were set on a deployed app, whoever learned the key could act as any user. They belong only in the test configuration, where `createTestApp` sets them with a fresh random key. See [Testing](./testing).

## The account lockout locks the owner out too <Badge type="warning" text="open: SEC-011" />

Besides the e-mail + IP limit, there is a per-account counter (`maxAttempts × 10` per window) checked **before** the password. An attacker with several IP addresses can fill it and lock the owner out for the window, even with the right password. A fix is pending in `@solobrand/auth`; meanwhile, watch the `auth.lockout` events and offer password recovery, which lifts the account lock. See [Registration and login](./auth/registration).
