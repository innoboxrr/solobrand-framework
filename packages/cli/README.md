# @solobrand/cli

The sb command line.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Status

<!-- Each CLI sub-front writes only its own subsection below. -->

### `sb build` + `sb deploy` (F5 build/deploy sub-front) — TERMINADO 2026-11-28

Implemented and tested; details in [`src/bundle/README.md`](src/bundle/README.md#status).
- `buildCommand` (`src/commands/build/`) and `deployCommand` (`src/commands/deploy/`), for the
  integrator to register in `src/registry.ts`.
- `sb build` writes the frozen `DeployBundle` to `.solobrand/build/`; proven over `templates/app`
  (modules, assets manifest with hashes, migrations SQL) and checked against the contract type.
- `sb deploy` uploads to SoloBrand; with no SoloBrand keys (or `--dry-run`) it only validates the build.
- `templates/github-actions/solobrand-deploy.yml`: test → build → deploy, hardened per SEC-010.
- Left: real `@solobrand/react` components (F6) in the template build; the template's Tailwind config
  path (see the bundle README).

### Commands (F5 commands sub-front) — TERMINADO 2026-11-28

`sb` = `src/bin.ts` → `runCli(argv)` in `src/registry.ts`, every command of the contract registered
(build/deploy included). No CLI framework: a tiny parser (`src/commands/support/args.ts`).

| Command | What it does |
|---|---|
| `sb new <name>` | copies `templates/app` (the copy shipped in the package; inside this monorepo, the repo's own; `--template` / `SOLOBRAND_TEMPLATE` override), fills `{{app_name}}`, `{{app_title}}`, `{{framework_version}}`, writes `.dev.vars` with a random `APP_KEY`, prints the next steps; runs nothing |
| `sb make:model\|request\|policy\|migration\|provider\|middleware\|test <Name>` | one deterministic file with huecos and `// @a-mano`; never overwrites without `--force`; migrations are `YYYY_MM_DD_HHMMSS_<snake>.ts` and get wired into `database/index.ts`, providers into `bootstrap/app.ts`, middleware into `app/http/middleware/index.ts` (otherwise the next step is printed) |
| `sb generate` (`sb import`), `verify`, `guard`, `audit`, `fix` | `@solobrand/generator` over a Node `FileSystem` (no symlinks followed); findings as `path:line  message  [kind]`, exit 1 on any; `generate --dry-run` |
| `sb dev`, `sb test` | `npx --no-install wrangler dev` / `vitest run` (never downloads); a clear install hint when missing; extra flags and args forwarded |
| `sb migrate [--rollback] [--pretend] [--database DB]` | compiles the TypeScript migrations (same file as `sb build`) to `.solobrand/migrations/*.sql`, then `wrangler d1 migrations apply --local`; `--rollback` runs the last applied `down()` and deletes its `d1_migrations` row |
| `sb add <pkg>` | `npm install @solobrand/<pkg>@<core version>` then the package's `solobrand.install` module |
| `sb outdated [--strict]`, `sb upgrade [--to x.y.z] [--dry-run]` | registry (npm_config_registry, https only) vs installed; lockstep to one version (all or nothing), codemods from `solobrand.codemods` in `(installed, target]` in version order, then `sb generate` |
| `sb doctor` | node ≥ 20, wrangler, @solobrand/* installed and in lockstep, app.json, manifest (`verify`), `.dev.vars` git-ignored, no secret-looking keys in wrangler.jsonc `vars`, deploy token (warn) |

Every command takes `--json` (one `{command, ok, exitCode, messages, data}` object on stdout).
Colors only on a TTY (`NO_COLOR`, `--no-color`, `FORCE_COLOR` respected). Exit codes: 0 ok,
1 findings/failure, 2 misuse. All text is keys in `src/output/messages.ts` (es + en, same keys —
tested); locale from `SB_LOCALE` / `LC_ALL` / `LANG`.

Package hooks (`solobrand.install`, `solobrand.codemods`): `{ "codemods": [{ "version": "0.2.0", "module": "./dist/codemods/0.2.0.js" }] }`
(or `{ "0.2.0": "./…" }`); the module exports a default (or `run`) function receiving
`{ cwd, out, from, to, version }` (install: `{ cwd, out, flags, version }`).

**Tested** (temp dirs, fake runner / fake registry, the real template and golden spec), each security
rule with the test that would break it: names are identifiers, never paths (`new`, `make:*`, `add`);
`new` never touches a non-empty folder and never copies template symlinks; hook/codemod paths
outside their package (`../`, absolute, escaping symlinks) are refused and never imported; tools run
with `npx --no-install` and without a shell; the D1 binding and the rolled-back migration name must
be identifiers before they reach wrangler/SQL; the registry must be https (http only for localhost);
`doctor` fails on an un-ignored `.dev.vars` and on secrets in `vars` (printing names, never values).
Checked by hand too: `sb new` → `sb generate` (golden spec) → verify/guard/audit clean → every
`make:*` → `tsc --noEmit` clean → `sb test` (template tests and a `make:test` pass).

**Publishing**: `prepack` copies `templates/app` into `packages/cli/templates/app` (`.gitignore`
travels as `gitignore`, `sb new` names it back) and `postpack` removes it; check with
`npm pack --dry-run -w @solobrand/cli` (AUD-44).

**Left**: `sb migrate --remote` is deliberately absent (production D1 is migrated by
SoloBrand on deploy); `make:*` does not wire policies/requests into the generated
`app/policies/index.ts` / routes (they are generated files: the next step is printed instead).
