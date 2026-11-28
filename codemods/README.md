# Codemods

`runner.mjs` applies the code changes a `@solobrand/*` release needs in an app, the way
`sb upgrade` will. Zero dependencies, Node ≥ 20.

```bash
node codemods/runner.mjs --from 0.2.0 --to 0.3.0 --cwd ../my-app --dry-run
node codemods/runner.mjs --from 0.2.0 --cwd ../my-app        # --to = installed version
```

Programmatic: `runCodemods({ cwd, from, to, dryRun?, packages?, only?, log? })` →
`{ ran, skipped, changed }`; `planCodemods(packages, from, to)`; `installedPackages(cwd)`.

## Declaring a codemod in a package

```json
"files": ["dist", "codemods", "README.md"],
"solobrand": { "codemods": { "0.3.0": "./codemods/0.3.0-rename-gate.mjs" } }
```

- Key = the version that introduces the change. Runs when upgrading across it:
  `from < key <= to`. Order: by version, then package name.
- Value = a `./relative` path inside the package (`..` and absolute paths are refused).
- The module exports `description` (one line) and a default `async function (api)`.

`api`: `cwd`, `dryRun`, `files(filter?: RegExp | (path) => boolean)`, `read(path)`,
`write(path, text)`, `log(msg)`. Paths are app-relative with `/`.

Guarantees the runner gives (and tests): writes are buffered and applied only after the
codemod returns, so a throwing codemod changes nothing; reads and writes outside the app are
refused; `node_modules`, `dist`, `.git`, `.wrangler`, `.solobrand`, `coverage` are never
listed; each applied codemod is recorded in `.solobrand/codemods.json` and never re-run;
`--dry-run` writes nothing, not even that ledger.

What a codemod must do: be idempotent; touch only what the breaking change needs; leave the
inside of `// @hueco … // @fin-hueco` blocks alone except for the exact rename it exists for.

Tests: `node --test codemods/*.test.mjs`. Policy: [`RELEASING.md`](../RELEASING.md).

## Status

- Implemented: runner, format, CLI, ledger, dry run, atomic writes, path confinement.
- Tested: `runner.test.mjs` (semver order, range selection, downgrade refusal, path escape,
  idempotency, dry run, failure atomicity, skipped dirs).
- Left: wiring into `sb upgrade` (CLI front / integrator); no package ships a codemod yet.
