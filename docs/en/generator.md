---
title: The generator and app.json
outline: deep
---

# The generator and app.json

In a SoloBrand app you do not write the skeleton. You describe the app in `app.json` — its models, their fields, who may do what — and `sb generate` writes every piece: the migration, the model, one FormRequest per action, the policy, the routes, a factory and the tests. The generator leaves **huecos** ("holes") wherever your business logic goes, and records what it wrote in a manifest so that `sb guard` can tell your code from an edited skeleton.

Generation is deterministic: the same `app.json` always produces the same bytes.

## `app.json`

```json
{
  "$schema": "https://solobrand.dev/schema/app.json",
  "app": "bookings",
  "framework": "^0.1.0",
  "locales": ["en", "es"],
  "auth": {
    "sessions": true,
    "api_tokens": { "scopes": ["dining_tables:write"] },
    "verify_email": false,
    "registration": "open"
  },
  "models": {
    "Customer": {
      "fields": {
        "name": "string|max:120",
        "email": "email|nullable",
        "phone": "phone|nullable"
      },
      "has_many": ["Booking"],
      "policy": { "owner": "user_id" },
      "searchable": ["name"]
    },
    "Booking": {
      "fields": {
        "date": "datetime",
        "party_size": "integer|min:1|max:20",
        "total": "money",
        "status": "enum:pending,confirmed,cancelled",
        "notes": "text|nullable"
      },
      "belongs_to": ["Customer"],
      "policy": { "owner": "user_id" },
      "events": { "store": "booking.created", "update": "booking.updated", "destroy": "booking.cancelled" },
      "soft_deletes": true
    },
    "DiningTable": {
      "fields": {
        "name": "string|max:60",
        "capacity": "integer|min:1|max:50",
        "active": "boolean|default:true"
      },
      "actions": ["index", "show", "store", "update"],
      "policy": { "public": ["index", "show"], "scopes": { "store": "dining_tables:write", "update": "dining_tables:write" } },
      "ui": false
    }
  }
}
```

The JSON Schema lives in the generator package (`schema/app.schema.json`); point `"$schema"` at it and your editor (or an AI assistant) completes and checks the file as you type.

### Top-level keys

| Key | Type | Meaning |
|---|---|---|
| `$schema` | string | Optional. The JSON Schema, for editors. |
| `app` | string | **Required.** kebab-case; becomes the package name. |
| `framework` | string | Optional. The semver range of `@solobrand/*` the spec was written for. |
| `locales` | `("es" \| "en")[]` | The app's languages. The first one also decides how table names are pluralized, unless `naming` is `"en"`. |
| `naming` | `"en" \| "locale"` | Optional (P24-135). `"en"`: model names are pluralized in English, like every identifier (`Contact` → `contacts`), whatever the locales. Absent (or `"locale"`): the first locale's rule, as before (`Contact` → `contactes` in an `es` app), so existing apps' tables never move. `sb new` writes `"en"`. A model's `plural` still wins. |
| `currency` | `{ base, display? }` | ISO 4217 currencies: `base`, the one it stores and charges in; `display`, the others it also shows prices in (converted for display only; not the base, no repeats). The daily cron of `src/worker.ts` keeps their exchange rates in `exchange_rates` through SoloBrand's `fx.rates` service (no charge); `readExchangeRates` and `@solobrand/core`'s `convert` use them. Without `currency`, or with the app not linked to SoloBrand, the cron does nothing. When the currencies change in the panel (a setting in D1), the app provides the host's `currency` part (host 1.1) and the cron uses it before app.json, which is only the default (precedence: host part → `currencySourceToken` → app.json); `currenciesView` builds the public answer (base, currencies to choose, rates with `stale`) and refreshes in the background. In the browser, `@solobrand/react`'s `useCurrencies(url)`, `<Converted>` and `<ChargedIn>` show the converted price («≈», with its rate's date) and the currency it is charged in. An older app gets the cron through `sb upgrade` (the 0.1.18 codemod of `src/worker.ts`). |
| `public` | `{ routes?, requests? }` | What the app opens to anyone on purpose (since 0.1.50): `routes` lists hand routes as `"METHOD /path"` (the path as its routes file writes it, with that file's group prefixes: `"GET /api/health"`); `requests`, FormRequest class names whose `authorize` returns `true`. Under `sb verify --strict`, the check SoloBrand runs before it deploys a push, any other hand route outside `auth`/`buyer` or open request is an error, and the error prints the exact entry to add. `sb new` lists `GET /api/health`. |
| `auth` | object | `sessions` (boolean), `api_tokens` (`false` or `{ "scopes": [...] }`), `verify_email` (boolean), `registration` (`"open"`, `"invite"` or `"closed"`). |
| `models` | object | **Required.** PascalCase singular names → model specs. |

### Model keys

| Key | Meaning |
|---|---|
| `fields` | Column name (snake_case) → field spec. See below. |
| `belongs_to` | Models this one points at (`["Customer"]` adds `customer_id`). A declared model or `User`. |
| `has_many` | Models that point at this one. |
| `actions` | Any of `index`, `show`, `store`, `update`, `destroy`. All five when omitted. |
| `policy.owner` | The column holding the owner's user id (`"user_id"`). Only the owner sees and changes a row; anyone else gets 404, never 403. |
| `policy.public` | Actions anyone may call, signed in or not. |
| `policy.scopes` | Action → the API token scope it requires (`{ "store": "dining_tables:write" }`). Scopes must be declared in `auth.api_tokens.scopes`. |
| `events` | Action → the CRM event emitted after it succeeds (`{ "store": "booking.created" }`). See [Events](./events-crm). |
| `soft_deletes` | `destroy` sets `deleted_at` instead of deleting the row. |
| `searchable` | Fields `?q=` searches on `index`. |
| `ui` | Generate the React module (default `true`). |
| `labels` | Optional (P24-135). What a person reads, per locale: `{ "es": { "title": "Contactos", "singular": "Contacto", "fields": { "name": "Nombre" }, "enum": { "status": { "active": "Activo" } } } }`. Identifiers stay English and each generated catalog (`web/src/modules/<module>/i18n.<locale>.json`) says its word; anything left out is the humanized identifier ("Name"). A field, enum or value the model lacks is an error. |

Anything not granted by `policy` is **denied**. A model with no `policy` exposes nothing.

### Field specs

A field spec is a pipe string, like a validation rule. The first segment is the type; the rest are modifiers or validation rules:

```json
"name": "string|max:120",
"party_size": "integer|min:1|max:20",
"total": "money",
"status": "enum:pending,confirmed,cancelled",
"notes": "text|nullable",
"active": "boolean|default:true"
```

**Types**

| Type | Aliases | Column / rule |
|---|---|---|
| `string` | | `t.string()` · `string` |
| `text` | | `t.text()` · `string` |
| `email` | | `email` |
| `url` | | `url` (http and https only) |
| `phone` | `phone_e164` | `phone_e164` |
| `uuid` | | `uuid` |
| `integer` | `int` | `t.integer()` · `integer` |
| `bigint` | | `t.bigInteger()` · `integer` |
| `boolean` | `bool` | `t.boolean()` · `boolean` |
| `date` | | `t.date()` · `date` |
| `datetime` | | `t.datetime()` · `datetime` |
| `json` | | `t.json()` · `json` |
| `money` | | `t.money()` · `money` — integer minor units, see [Money](./database/money) |
| `enum:a,b,c` | | a string column · `in:a,b,c` |

**Modifiers**

| Modifier | Effect |
|---|---|
| `nullable` | The column is nullable and the rule `nullable`; without it the field is `required`. |
| `required` | Accepted; it is already implied by not being `nullable`. |
| `unique` | A unique index and the `unique` rule (on `store`). |
| `index` | An index on the column. |
| `hidden` | Added to the model's `hidden`: never serialized. |
| `min:n`, `max:n` | The validation rules (length for strings, value for numbers). |
| `default:v` | The column default. |

**Validation rules passed through** to the FormRequest unchanged: `sometimes`, `between`, `in`, `not_in`, `regex`, `confirmed`, `same`, `different`, `alpha`, `alpha_num`, `alpha_dash`, `starts_with`, `ends_with`, `exists`, `numeric`. See [Validation](./validation).

An unknown rule is an **error**, not a silent pass-through: a typo such as `nulable` never becomes a rule.

### What the parser refuses

`parseSpec` is strict, and every problem is reported with its JSON path (`models.Booking.fields.total`):

- unknown keys anywhere;
- a non-kebab app name, a non-PascalCase model, a non-snake_case field;
- names longer than 64 characters, JavaScript reserved words and reserved model names (`Model`, `Promise`, `Request`, `User`, …);
- `__proto__`, `constructor` and `prototype` keys anywhere in the raw JSON;
- declaring the owner column, `id`, the timestamps or a `belongs_to` key as a field;
- relations to undeclared models, events or policy actions that are not among the model's actions, `searchable` fields that do not exist, scopes not declared in `auth.api_tokens`;
- enum values and defaults containing quotes, backslashes or newlines.

These checks exist because names from `app.json` end up in generated code, SQL and file paths. `generate()` validates the spec again before any piece runs.

## Generating <Badge type="warning" text="under construction" />

The `sb generate` command is still being wired into the CLI; the engine it runs, documented here, is implemented and tested (and callable from code, see below).

Run the generator whenever `app.json` changes:

```bash
npx sb generate
```


### What gets generated

| Piece | Files |
|---|---|
| `migration` | `database/migrations/2026_01_01_1000NN_create_<table>.ts` |
| `model` | `app/models/<Name>.ts` |
| `request` | `app/http/requests/<name>/<Action><Name>Request.ts`, one per action |
| `policy` | `app/policies/<Name>Policy.ts` |
| `routes` | `app/routes/<name>.ts` |
| `factory` | `database/factories/<Name>Factory.ts` |
| `test` | `tests/<name>.test.ts` |
| app level | `app/http/support.ts`, `database/migrations/index.ts`, `app/routes/index.ts`, `app/policies/index.ts`, `tests/support.ts` (once) |

Conventions:

- Resources live under `/api/<kebab plural>`: `GET /api/bookings` (index), `POST` (store, 201), `GET /api/bookings/:id` (show), `PATCH` (update), `DELETE` (destroy, 204).
- `index` answers `{ data, meta }` and reads `?page`, `?per_page` (at most 100, default 15) and `?q`.
- Table names are the snake-case plural of the model in the app's first locale (`es`: `Cliente` → `clientes`, `Profesional` → `profesionales`; `en`: `Category` → `categories`). With `naming: "en"` always English (`Contact` → `contacts`).
- Gate subjects are the model names and abilities are the action names; `app/policies/index.ts` registers `gate.policy('Booking', BookingPolicy)`.

### A generated FormRequest

This is `StoreBookingRequest`, generated from the `app.json` above:

```ts
// Generated by @solobrand/generator from app.json. Edit only inside huecos.
export class StoreBookingRequest extends FormRequest {
  override readonly status = 201;

  override authorize(ctx: HttpContext): Promise<boolean> {
    return allows(ctx, 'store', Booking);                  // one line, through the gate
  }

  override rules(ctx: HttpContext): RuleSet {
    return {
      customer_id: ['required', 'integer', ownedBy(ctx, 'customers', 'user_id')], // the parent must be yours
      date: 'required|datetime',
      party_size: 'required|integer|min:1|max:20',
      total: 'required|money',
      status: 'required|string|in:pending,confirmed,cancelled',
      notes: 'nullable|string',
    };
  }

  override async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>): Promise<Record<string, unknown>> {
    const db = ctx.container.make(dbTokens.database);
    let data = pick<BookingAttrs>(input, Booking.fillable);  // mass-assignment allowlist
    let result: Record<string, unknown>;
    // @hueco store.before
    // @fin-hueco
    // @hueco store.handle
    const at = now(ctx);
    const id = await Booking.query<BookingAttrs>(db).insert({ ...data, user_id: userOf(ctx).id, created_at: at, updated_at: at });
    const row = await Booking.query<BookingAttrs>(db).where('id', id).firstOrFail();
    result = new Booking(row).toJSON();
    // @fin-hueco
    // @hueco store.after
    // @fin-hueco
    await emit(ctx, 'booking.created', result);               // only after success
    return result;
  }
}
```

Every request has three huecos: `<action>.before`, `<action>.handle` — preloaded with the default implementation, which you may replace — and `<action>.after`. `data` and `result` are `let` so the `before` hueco can adjust the input and the `after` hueco the output.

The policy it consults is just as readable:

```ts
/** Deny by default: an ability not listed here is refused. */
export const BookingPolicy: Policy<BookingSubject> = {
  index: () => true, // any signed-in user; rows are scoped to their user_id
  show: (user, row) => owns(user, row),
  store: () => true, // any signed-in user; rows are scoped to their user_id
  update: (user, row) => owns(user, row),
  destroy: (user, row) => owns(user, row),
};
```

### What the generated code guarantees


Each of these has a test in the generator, and the generated tests check them again in your app:

- **Deny by default.** A policy lists an ability only when `app.json` grants it: `public`, an `owner` (signed-in users, rows scoped to their owner column) or a token `scope`.
- **Another user gets 404, never 403.** Row actions (`show`, `update`, `destroy`) load the row and ask the gate with `{ hide: true }`; owned queries also filter by the owner column. Soft-deleted rows do not exist.
- **The owner comes from the session.** The owner column is never fillable and never in the rules.
- **No IDOR through a foreign key.** A `belongs_to` pointing at an owned model is validated with `ownedBy(...)`: the parent must belong to the same user, or the request gets a 422.
- **Mass assignment allowlist.** Input is `pick`ed through `Model.fillable`, after validation.
- **Every non-public action sits behind `auth`.**
- **Events after success only.** A failure to emit never fails the request.
- Money is `t.money()` plus the `money` rule.

### Generated tests

`tests/<name>.test.ts` covers, per model: a guest gets 401, the signed-in happy path through every action, invalid input gets 422 with the fields at fault, and another user gets 404 and never sees the row. See [Testing](./testing).

### Generated and once files


Every file has a kind:

- **generated** — rewritten on every `sb generate`; huecos are preserved.
- **once** — written only if it is missing (for example `tests/support.ts`). After that it is yours.

Files that are only yours — your providers, `app/routes/api.ts`, `config/`, `web/src/App.tsx` — are never touched.

### Programmatic use


The CLI and the MCP server use the same API, which you can call too:

```ts
import { parseSpec, generate, verify, guard, audit, fix, memoryFileSystem } from '@solobrand/generator';

const spec = parseSpec(appJsonText);      // Result<AppSpec>
if (!spec.ok) console.error(spec.error);  // errors keyed by JSON path
const report = await generate(spec.value, fs, { root: '.' });
// { written, unchanged, skipped, orphans, obsolete, files }
```

`generate(spec, fs, { root, dryRun })` takes a `FileSystem` port (`read`, `write`, `list`), so it runs in Node, in tests (`memoryFileSystem()`) and in the MCP. With `dryRun: true` it writes nothing and returns what would change.

### Known limits

- The frontend pieces (a React module per model) have not landed; `ui` is accepted but nothing is generated for it yet.
- Keeping `config/auth.ts` in sync with the `auth` block of `app.json` is not automated yet: change both.
- `?q` searches the first `searchable` field only.
- `unique` is checked on `store` only (the rule has no "ignore this row"); the database constraint still holds on update.
- A token missing a scope gets 404, not 403, on row actions, because the row check hides.
- Adding a model that an existing one comes to depend on renumbers later migrations.

## Huecos

A hueco is the only place where you write code inside a generated file:

```ts
// @hueco store.handle
...your code...
// @fin-hueco
```

Markers are whole lines. Besides `//`, a marker may be written as `/* … */`, `{/* … */}` (JSX), `#` or `<!-- … -->`, so every kind of file can carry them. Hueco names match `[A-Za-z0-9_.:-]+` and are unique within a file.

When you regenerate, the generator writes the new skeleton and puts each hueco's body back **by name**. Change a field in `app.json`, run `sb generate`, and your code is still there.

### Orphans

Nothing you wrote is ever lost:

- A hueco that no longer exists in the new skeleton (you renamed or removed its action) goes to `.solobrand/orphans/<path>/<name>.txt`.
- A file the spec no longer produces has its huecos moved to the orphans as well.
- A file with broken markers (an unclosed hueco) is kept whole as `.solobrand/orphans/<path>/__file__.txt`.
- A generated file edited **outside** its huecos (its skeleton no longer matches the manifest) is never overwritten silently: `generate` refuses and writes nothing (`refused` in the report). With `--force` (and always in `sb fix`) the whole file is first kept as `.solobrand/orphans/<path>/__file__.txt`.
- Files checked out with CRLF (Git for Windows, `core.autocrlf=true`) are read as LF: hashes, huecos and `guard` ignore the line ending, and a rewritten file keeps the one it had. New files are LF; the app template ships a `.gitattributes` with `* text=auto eol=lf`.

A second, different orphan with the same name is numbered, never overwritten. `generate` reports orphans and obsolete files; it leaves obsolete files on disk. The CLI deletes them only with a yes: `sb generate --prune`, or «y» to its question in an interactive terminal. Each one is copied first to `.solobrand/orphans/<when>/<path>`, and a «no» is remembered in `.solobrand/obsolete.json` for a later `--prune` (P24-67).

## The manifest

`.solobrand/manifest.json` records, for each file the generator wrote, the SHA-256 of its contents **with every hueco emptied**, its kind, the piece that wrote it and its hueco names; plus the SHA-256 of `app.json` and the generator version:

```json
{
  "version": 1,
  "framework": "0.1.0",
  "spec": "…sha256 of app.json…",
  "files": {
    "app/http/requests/booking/StoreBookingRequest.ts": {
      "hash": "…",
      "kind": "generated",
      "generator": "request",
      "huecos": ["store.before", "store.handle", "store.after"]
    }
  }
}
```

Because the hash ignores what is inside the huecos, editing a hueco never invalidates it; editing the skeleton always does. Commit the manifest.

## verify / guard / audit / fix <Badge type="warning" text="under construction" />

The checks are implemented as the `verify`, `guard`, `audit` and `fix` functions of `@solobrand/generator`; the `sb` commands that run them are still being wired into the CLI.

Run the checks before every commit (the template's `npm run verify` runs `sb verify && sb guard`). Each reports findings with a path, a line where known, and a message.

| Command | Finding kinds | Catches |
|---|---|---|
| `sb verify` | `missing_file`, `stale`, `spec_invalid`, `spanish_identifier` | A generated file is missing; `app.json` changed and was not regenerated (the spec, each file whose skeleton would change, files not generated yet, obsolete files); `app.json` is invalid (with its JSON path and line); a table, column or index of the final schema carries a Spanish word (below). |
| `sb guard` | `edited_outside_hueco`, `unknown_hueco` | A generated file was edited outside its huecos (with the first differing line); a hueco was smuggled in that the skeleton does not have; broken markers; a hueco with unbalanced braces or one that reaches the class (`prototype`, `static { … }`; `sb verify` reports these too). `once` files are not guarded. |
| `sb audit` | `hand_rolled_without_mark` | A file in `app/routes`, `app/http/requests` or `app/policies` that the manifest does not know and that is not marked `// @a-mano`. |
| `sb fix` | | Regenerates the skeletons from `app.json`, keeping hueco code, and reports what it fixed and what remains. |

### The schema is English (`spanish_identifier`)

Tables, columns, indexes and code are English; only the text users read is Spanish, through `lang/`. `sb verify` replays every migration of the app without running it (`database/migrations/*.ts` and `plugins/<id>/migrations/*.ts`, not the framework's), in name order, through `create`, `table`, `drop`, `dropIfExists`, `rename`, `dropColumn`, `renameColumn` and the common DDL in `raw(sql)` (`CREATE TABLE`, `ALTER TABLE … ADD/DROP/RENAME`, `DROP TABLE`, `CREATE INDEX`). It judges the **final** schema, not the history: a migration that already ran in production is never edited or removed, so a Spanish table is fixed by a later migration that creates the English one, copies the rows and drops the old one (or renames it), and from then on `verify` passes. Each finding names the migration file and line, the table, the identifier and the word. A migration that cannot be read without running it (a computed name, a helper that builds the tables) is skipped.

A `drop`/`dropIfExists` inside a loop is followed when the loop runs over a literal array: `for (const t of ['a', 'b'])`, `for (const t of TABLES)` with a `const TABLES = [...]` of the same file, or `.forEach`. When the array cannot be read without running it, `verify` does not guess: what existed before that migration may be gone, so those names are not judged and **one advisory** `schema_unverifiable` (yellow, never failing) says how many Spanish names were left unjudged. Write the drop with literal names and they are judged again.

The word list is `packages/generator/src/checks/spanish-words.ts` (whole words, case- and accent-insensitive, with their regular plural; words that are English too, such as `total`, `color` or `general`, are left out). A genuine proper noun is declared in the migration file that introduces it:

```ts
// sb-allow-identifier: monterrey
```

### `// @a-mano`

Hand-written routes, requests and policies are welcome; they just have to say so. Put `// @a-mano` ("by hand") at the top of the file and `sb audit` accepts it:

```ts
// @a-mano — routes written by hand.
import { respond, type Router } from '@solobrand/http';

export function apiRoutes(router: Router): void {
  router.group({ prefix: '/api', name: 'api.' }, (r) => {
    r.get('/health', () => respond({ status: 'ok' })).name('health');
  });
}
```

The point of `audit` is that a reviewer — person or AI — can trust that every unmarked route, request and policy came from `app.json` and carries its guarantees.

## Huecos as data: `sb huecos`, `sb edit` and who reads each contract

So that SoloBrand's chat, the app studio and the client's Claude can edit an app's repository without
touching the skeleton (P24-121/122, since 0.1.30):

| Contract | What it is | Produced by | Read by |
|---|---|---|---|
| `huecos@1` (`sb huecos --json`) | Every manifest file with its owner (`generated`: only its huecos are the app's; `once`: wholly the app's), its huecos (name, opening and closing lines, line count, sha256 of the body), broken markers, unknown or missing huecos, and whether the skeleton was edited. Any file outside the manifest is the app's | the generator | SoloBrand (studio and chat, to know what it may edit) and the build Action |
| `sb edit --from edits.json` | Edits `{file, hueco, body}` (the body of a generated file's hueco) or `{file, contents}` (a whole file of the app), applied **all or nothing**, then `guard` on the result. Refusals with stable codes: `invalid_edit`, `path_not_allowed` (absolute paths, `..`, `.solobrand/`, `.git/`, `node_modules/`, `app.json`), `skeleton_is_generated`, `file_missing`, `not_generated`, `broken_markers`, `unknown_hueco`, `duplicate_edit`. Exit 0 applied, 1 refused, 2 bad input | the CLI | the Action: the chat pushes a branch, the Action runs `sb edit` (when it carries `edits.json`), `sb guard`, `sb build`, and only then merges and deploys. Not a SoloBrand service |
| `sb guard --json` | Findings `{kind, path, line, messageKey, params, message}`, exit 0/1 | the CLI | the app's Action (informative) and SoloBrand's verifier (`--strict`) |
| `sb verify --json --strict`, `sb guard --json --strict` (since 0.1.49) | The same envelope (`ok`, `exitCode`, `data.findings`) plus `data.framework`, the generator version that judged; with `--strict` a check that could not run (`semantic_unchecked`) fails instead of passing. A crash is `ok: false` too | the CLI | SoloBrand's own verifier (NodeAppWorkbench), which runs it on the pushed tree with its pinned CLI: the condition to deploy a push |
| `conformance/huecos.json` (`@solobrand/generator/conformance/huecos.json`) | Vectors: a text → its huecos (name, line, body, sha256), marker problems and the skeleton the manifest hashes | the generator (a test pins it to `scanHuecos`) | SoloBrand's PHP test (`Support/Framework/Huecos.php`), which only serves the editor's quick preview and must read exactly the same |
| `conformance/ownership.json` (`@solobrand/generator/conformance/ownership.json`, `ownership@1`, since 0.1.47) | The protected paths an app never changes (`.github/**`, the manifest, `src/worker.ts`, `.dev.vars*`, `.env*`, `*.pem`) and how a file's state is read: `protected`, `app`, `generated`, `edited` (changed outside its huecos, not adopted), `adopted` (a generated file the app took over: the manifest kind `adopted` with `base`, the sha256 of the framework's last text, kept in `.solobrand/base/<path>`) and `merge_pending` (`.solobrand/merges/<path>` exists) | the generator (a test pins it to `ownershipState` and `protectedPattern`) | the Studio and its chat, as a quick warning; `sb guard` and SoloBrand's push check are the authority |

`sb huecos --json` reports an adopted file with kind `adopted` (every line is the app's).

The **Action is the authority**: the editor's preview may be wrong, the build's `guard` is not. A
hueco marker is a whole line that **starts** with a comment (`//`, `/*`, `{/*`, `#`, `<!--`) followed by
`@hueco <name>` or `@fin-hueco`; an `@hueco` after code or without a comment is not a marker.

## Regenerating safely

The loop is always the same: edit `app.json`, regenerate, check, test.

```bash
npx sb generate
npx sb verify && npx sb guard
npx sb test
```

- **Write only inside huecos.** Anything else in a generated file is rewritten by the next `sb generate`, and `sb guard` reports it before that happens.
- **Renaming is moving.** Renaming a model, field or action renames the huecos that depend on it; their old bodies land in `.solobrand/orphans/`. Copy what you need into the new hueco, then delete the orphan file.
- **Try it first.** `generate(spec, fs, { root, dryRun: true })` returns what would change and writes nothing.
- **Commit `app.json`, the generated files and `.solobrand/manifest.json` together**, so the manifest always describes the code next to it. CI runs `sb verify` (the deploy workflow template does), so a stale tree never ships.
- **If you edited the skeleton by mistake**, `sb fix` regenerates it from `app.json` and keeps every hueco's code.
- **Obsolete files are reported, not deleted**: remove them yourself once you have checked their huecos were saved.
