# @solobrand/generator

app.json to code: manifest with hashes, huecos, verify/guard/audit/fix.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Status — backend pieces (F4, backend sub-front)

`src/pieces/backend/` exports `backendPieces`: migration, model, FormRequests with huecos,
policy (deny by default), routes behind `auth`, factories and generated tests per model, plus
the app-level helpers and indexes. Implemented and tested (snapshots, `tsc --noEmit` of the
generated app, and an e2e run of the generated tests against the real kernel, auth and D1).
SEC-009 is closed on this side (the pieces refuse unsafe names and paths on their own) and
SEC-004 too (owner filter emitted as the db `ownedBy` scope; `?q` over every searchable field in
one group). The e2e runs the generated tests against the real stack, no stand-ins.
TERMINADO 2026-11-28. Details, conventions and what is left:
[`src/pieces/backend/README.md`](src/pieces/backend/README.md).

## How it works (core: spec · engine · manifest · checks)

```ts
import { parseSpec, generate, verify, guard, audit, fix, memoryFileSystem } from '@solobrand/generator';

const spec = parseSpec(appJsonText);           // Result<AppSpec>: validation_failed, errors keyed by JSON path
if (!spec.ok) console.error(spec.error);       // e.g. models.Reserva.fields.total: ['generator.spec.unknown_type']
const report = await generate(spec.value, fs, { root: '.' }); // { written, unchanged, skipped, orphans, obsolete, files }
```

- **app.json** — `parseSpec` (zod, strict: unknown keys are errors) then meaning checks: kebab app name,
  PascalCase models, snake_case fields, every field spec parsed into a typed field (`parseFieldSpec`: type,
  modifiers, rules; an unknown rule such as `nulable` is an error), relations to declared models (or `User`),
  owner/reserved/foreign-key columns not declared as fields, scopes declared in `auth.api_tokens`, events
  and policy actions among the model's actions, searchable fields that exist. Every problem has its path.
  Editors and AIs: `schema/app.schema.json` (`"$schema"` in app.json).
- **Engine** — pieces from `src/pieces/registry.ts` (backend, frontend; a folder not landed yet is skipped)
  run once with `model = null` and once per model; files sorted by path; duplicate or unsafe paths
  (`../`, absolute, the manifest, orphans) are refused. `once` files are written only if missing.
  Huecos (`// @hueco name` … `// @fin-hueco`; also `{/* */}`, `/* */`, `#`, `<!-- -->` markers) are put back by
  name. A hueco that no longer exists, or a file the spec no longer produces, or a file with broken markers
  (kept whole as `__file__.txt`) goes to `.solobrand/orphans/<path>/<name>.txt` and is reported — never
  lost, never overwritten (a second different orphan is numbered). `dryRun` writes nothing.
- **Manifest** — `.solobrand/manifest.json`: per file sha256 of the contents with huecos emptied, kind,
  generator, hueco names; sha256 of canonical app.json; `GENERATOR_VERSION` (a test keeps it equal to
  package.json — bump both together).
- **Checks** (Findings with `path`, `line` where known, `messageKey`/`params`, English `message`):
  `verify` (missing files, invalid app.json with JSON path and line, `stale` when app.json changed:
  the app.json itself, each file whose skeleton would change, files not generated yet, obsolete files),
  `guard` (generated file edited outside huecos — with the first differing line when app.json still
  matches —, smuggled `unknown_hueco`, broken markers; `once` files are the app's), `audit`
  (`app/routes`, `app/http/requests`, `app/policies` files not in the manifest and without `// @a-mano`),
  `fix` (regenerates the skeletons from app.json keeping huecos; returns what it fixed and what remains).
  `*With(fs, root, pieces)` variants take explicit pieces.
- `FileSystem.list(dir)` returns files under `dir` recursively; entries may be relative to `dir` or prefixed
  with it. `memoryFileSystem()` is the in-memory one for tests and the MCP. All texts: `generatorMessages`
  (es, en).

## Status (core sub-front) — TERMINADO 2026-11-28

- **SEC-009 (gate side)**: `parseSpec` accepts only plain identifiers — models `PascalCase` ≤64 and not a
  reserved name (`Model`, `Promise`, `Request`, `User`…), fields/owner snake_case ≤64 and not a JS
  reserved or prototype word, `__proto__`/`constructor`/`prototype` keys refused anywhere in the raw JSON,
  events `a.b`, scopes `resource[:verb]`, enum values and defaults without quotes, backslashes or newlines.
  `generate()` re-validates the spec before any piece runs, and refuses piece paths that are absolute,
  contain `..`, `.`, a backslash or NUL, or point at the manifest/orphans (`security.test.ts`). The
  `modelInfo()` defense-in-depth check named in SEC-009 is the backend sub-front's (`src/pieces/backend`).
- **SEC-014 fixed**: a top-level `__proto__` / `constructor` / `prototype` key is returned as an `err`
  Result with its JSON path (errors are own properties), never thrown.
- **Pieces registry**: static imports of `backendPieces` then `frontendPieces` (`pieces/registry.ts`, tested);
  duplicate piece names are refused at load.
- **Decision (2026-11-28, without the owner, as the integrator asked)**: no reply was sent to the integrator
  session from here — that needs the owner's trusted-device approval, which stays the owner's call; this
  Status is the report.

- **Implemented**: `parseSpec`, `validateSpec`, `parseFieldSpec`, `specFields`, JSON Schema, engine
  `generate`/`generateWith`, hueco scan/restore, orphans, manifest, `verify`, `guard`, `audit`, `fix`,
  pieces registry, es/en messages.
- **Tested** (`src/spec`, `src/engine`, `src/checks`): regenerate twice = identical bytes (fake pieces and the
  real backend pieces on `fixtures/reservas.app.json`); dryRun; `once` never overwritten; edit inside a hueco
  survives regeneration; renamed hueco → orphan; removed file → orphans; broken markers → whole file kept;
  duplicate/unsafe piece paths refused; guard catches an `authorize` edit outside a hueco with its line and a
  smuggled hueco, fix undoes it and keeps hueco code; renamed field → stale; audit flags unmarked hand-rolled
  requests/policies; field parser agrees with the backend pieces' `parseField`; es/en keys match.
- **Left**: a Node `FileSystem` lives in the CLI (this package's build has no `@types/node`);
  `generate` leaves obsolete files on disk (reported in `obsolete`) for the CLI to delete after the user agrees.
