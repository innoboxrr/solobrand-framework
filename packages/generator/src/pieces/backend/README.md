# Backend pieces (F4 · generator, backend sub-front)

`backendPieces: PieceGenerator[]` (from `./index.ts`) turns each model of an `AppSpec` into
the TypeScript an app compiles against the frozen contracts of `@solobrand/http`, `db`,
`auth`, `validation`, `platform` and `testing`. Every piece is pure: same `app.json`,
same bytes (2-space indent, single quotes, one trailing newline).

The engine calls each piece once with `model = null` (app-level files) and once per model;
a piece returns `[]` for the calls it does not handle. `generateBackend(spec)` does exactly
that and sorts by path (used by the tests).

| Piece | Files | Kind |
|---|---|---|
| `migration` | `database/migrations/2026_01_01_1000NN_create_<table>.ts` | generated |
| `model` | `app/models/<Name>.ts` — `<Name>Attrs`, table, fillable, hidden, casts, relations | generated |
| `request` | `app/http/requests/<name>/<Action><Name>Request.ts` (one per declared action) | generated |
| `policy` | `app/policies/<Name>Policy.ts` | generated |
| `routes` | `app/routes/<name>.ts` | generated |
| `factory` | `database/factories/<Name>Factory.ts` | generated |
| `test` | `tests/<name>.test.ts` | generated |
| `backend` (app level) | `app/http/support.ts`, `database/migrations/index.ts`, `app/routes/index.ts`, `app/policies/index.ts`, `tests/support.ts` (`once`) | |

## What the generated code guarantees

- **Deny by default.** A policy lists an ability only when `app.json` grants it: `public`,
  an `owner` (signed-in users, rows scoped to their owner column) or a token `scope`.
- **Another user gets 404, never 403.** Row actions (`show`, `update`, `destroy`) load the
  row and ask the gate with `{ hide: true }`; every owned query also filters by the owner
  column (defense in depth). Soft-deleted rows do not exist.
- **The owner comes from the session.** The owner column is never fillable nor in the rules;
  declaring it as a field is refused (`ModelSpecError`).
- **No IDOR through a foreign key.** A `belongs_to` pointing at an owned model is validated
  with `ownedBy(...)`: the parent must belong to the same user (else 422). Unowned parents
  use `exists:table,id`.
- **Mass assignment allowlist.** Input is `pick`ed through `Model.fillable`, after validation.
- **Every non-public action sits behind `auth`.** Public ones get their own group.
- **Events after success only**, after the `.after` hueco; a failure to emit never fails
  the request.
- **Names are checked before they reach code, SQL or paths (SEC-009).** `parseSpec` is the
  gate, but every piece refuses on its own (`assertSafeModel`, `ModelSpecError` with the JSON
  path): model and relation names `^[A-Z][A-Za-z0-9]{0,63}$`; field, owner and searchable
  names `^[a-z][a-z0-9_]{0,63}$` (not `id`/timestamps, not a belongs_to key); events
  `^[a-z0-9]+(\.[a-z0-9_]+)+$`; scopes `^[a-z0-9_]+(:[a-z0-9_*]+)?$`; actions from the five;
  enum values letters, digits, `_ . -` and spaces. A model passed to a piece must be one of the
  app's. Every `GeneratedFile.path` is checked relative, without `..` or backslashes
  (`UnsafePathError`). Literals are still emitted through `q()`.
- Money is `t.money()` + the `money` rule (integer minor units). Raw SQL in `ownedBy` uses
  bound parameters and checked identifiers.

Each FormRequest has `// @hueco <action>.before`, `.handle` (preloaded with the default
implementation) and `.after`; `authorize()` is one line.

## Conventions other fronts rely on

- Resources live under `/api/<resource>` (`r.resource('<kebab plural>', …)`), row routes use
  `:id`, update is `PATCH`, destroy answers `204`. Index answers `{ data, meta }` with
  `?page`, `?per_page` (≤ 100) and `?q` (first `searchable` field).
- Table names: snake plural of the model, plural by the app's first locale (`es`: Cliente →
  `clientes`, Profesional → `profesionales`; `en`: Category → `categories`).
- Gate subjects are the model names: `registerPolicies(gate)` in `app/policies/index.ts`
  does `gate.policy('<Name>', <Name>Policy)`; abilities are the action names.
- The template (F5) provides `app/kernel.ts` exporting `kernel(env): Kernel` that wires
  `registerRoutes` and `registerPolicies`, binds the database, gate and (optionally) the
  platform client. `tests/support.ts` (written once, then the app's) imports it.
- Migration names use a fixed date, `2026_01_01_1000NN`, ordered parents first, so output is
  byte-stable. They must sort after the auth migrations (which create `users`).

## Status

**Implemented:** field-spec parsing (`string text email url phone uuid integer bigint boolean
date datetime json money enum:` + `nullable unique index hidden min max default` + pass-through
rules), naming/plurals, migration order with cycle detection, and every piece listed above.

**Tested** (`backend.test.ts`, `typecheck.test.ts`, `e2e.test.ts`): snapshots of every file generated from
`fixtures/reservas.app.json` (`__snapshots__/reservas/**.snap`); determinism; formatting
(2-space, single quotes, no trailing spaces); huecos well formed in every request; one-line
`authorize()` through the gate; one test per security rule above (owner not fillable, owner
scoping + hide, FK ownership, deny by default, scopes, auth middleware, SEC-009 hostile names
and paths, also in `security/tests/generator/pieces.test.ts`); field errors with
paths; plurals; and `tsc --noEmit` of the generated app (fixture + a kitchen-sink spec with
every field type) against the contracts with the repo's strict config plus `noUnusedLocals`,
with `@ts-expect-error` sentinels proving the contracts resolved.

`e2e.test.ts` generates the fixture app, wires it like the template's kernel would (real
`createKernel`, router, validator, query builder, migrator, `authProvider` with its `auth`
middleware, in-memory D1 via `@solobrand/testing`) and runs the 16 generated tests with vitest:
all pass, and breaking the owner check in the policy makes "another user gets 404" fail.

**Left / known limits:**
- The e2e run uses three stand-ins until their fronts land: a minimal Gate (F3's
  `defaultAuthParts.gate` is still `notImplemented`), the `actingAs` hook as a global
  middleware (the guards do not read it yet; see CONTRACT-CHANGES.md), and db's real
  `createMigrator` re-exported, because `packages/db/src/index.ts` still exports the stub.
- `?q` searches the first `searchable` field only: the query builder has no grouped
  `orWhere`, and an ungrouped one would escape the owner scope.
- `unique` is checked on store only (the rule has no "ignore this row"); the DB constraint
  still holds on update.
- A token missing a scope gets 404 (not 403) on row actions, because the row check hides.
- Adding a model that an existing one comes to depend on renumbers later migrations.
