# @solobrand/cli · `sb build` + `sb deploy` (F5 build/deploy sub-front)

Files: `src/bundle/**` (the engine), `src/commands/build/**` (`buildCommand`),
`src/commands/deploy/**` (`deployCommand`, `makeDeployCommand({ env, fetch })`),
`templates/github-actions/solobrand-deploy.yml`. The integrator registers both
commands in `src/registry.ts`.

## `sb build [--entry <file>]`

Writes `.solobrand/build/`:

| Path | What |
|---|---|
| `bundle.json` | the frozen `DeployBundle` |
| `build-info.json` | `{ fingerprint, builtAt }`: sha256 of the app sources, for `sb deploy`'s stale check (sidecar, not part of `DeployBundle`) |
| `modules/*` | the Worker: esbuild, `platform: neutral`, ESM, conditions `workerd`/`worker`/`browser` (as wrangler), `es2022`, minified, code splitting (dynamic `import()` → chunks), external `.map` source maps (kept locally, not listed as modules). Main is `index.js`, first in `modules`. `cloudflare:*` and `node:*` stay external. |
| `assets/*` | `web/` built with Vite (only if `web/index.html` exists; the app's `vite.config` applies) |

- **Entry:** `--entry`, else package.json `"solobrand": { "main": … }`, else the first of
  `src/worker.ts`, `app/worker.ts`, `worker.ts`, `src/index.ts`.
- **App:** `app` in `app.json`, else package.json `name` without scope.
- **framework:** `@solobrand/core@<installed version>`.
- **Assets manifest:** `"/path" → { hash, size }`, hash = first 32 hex of sha256 over the bytes.
  Symlinks / odd names in the output are refused (nothing outside the build ships).
- **Migrations:** `database/migrations/index.ts` is bundled for Node and imported. It exports
  `allMigrations`, or `migrations` (then `authMigrations` from `@solobrand/auth` goes first when the
  app depends on it; the same object listed twice counts once, two objects with one name are an error).
  Sorted by name like the Migrator, then each `up()` runs on `createSchema(state)` from the app's
  `@solobrand/db`, carrying the state forward (table rebuilds know the columns). Pure: no database.
  The bundle carries **every** migration; the deployer applies those its `_migrations` ledger lacks.
- **assetsConfig:** `{ not_found_handling: 'single-page-application', run_worker_first: ['/api/*', '/auth/*'] }`.
- **Limits (before bundle.json is written):** ≤ 100 000 asset files, ≤ 25 MiB each, ≤ 64 MiB of code.
  The build dir is wiped first, so a failed build never leaves a deployable bundle.

## `sb deploy`

`POST ${SOLOBRAND_API_URL}/api/v1/apps/{app}/bundles`, `Authorization: Bearer ${SOLOBRAND_DEPLOY_TOKEN}`,
multipart: part `bundle.json`, then one part per module (`modules/<name>`) and per asset
(`assets/<path>`), each field named by its path in the build. Expects `{ data: { version, url } }`
(or the bare object) and prints both.

Refuses: no token; no URL; a URL that is not `https:` (plain `http:` only for `localhost`,
`127.0.0.1`, `[::1]`) or carries credentials; no build; a **stale** build (sources changed after
`sb build`); a `bundle.json` that fails the shape check or whose paths leave the build dir.
Redirects are not followed (the token is never replayed elsewhere) and the token is redacted from
every error printed.

## Status

**Implemented:** everything above; `buildCommand`, `deployCommand`; es/en messages
(`bundleMessages`, `cli.build.*`, `cli.deploy.*`); the GitHub Actions template.

**Tested** (`build.test.ts`, `deploy.test.ts`, over `__fixtures__/app` with real esbuild and Vite):
bundle shape and default `assetsConfig`; minified ESM chunks + maps; the bundled Worker serves a
request; manifest hashes/sizes byte-exact; migrations SQL sorted with state carried forward (CREATE
then ALTER); auth migrations ordering/dedupe; invalid migrations fail with the db key; each
Cloudflare limit; symlink refusal; entry/app-name resolution; fingerprint ignores output and catches
any source change. Security: no token / no URL → no request; http/credentials URLs refused;
stale build refused; six tampered-path bundles refused with zero requests; app slug validated before
it goes into the URL; token absent from rejection, network and command output; `redirect: 'error'`.

**Left:**
- `@solobrand/db` does not export `createSchema` from its root yet (the integrator re-exports
  `schema/index.ts`); until then an app with migrations gets `cli.build.no_schema`. Tests use the
  real `createSchema` from source.
- Source maps are not uploaded (`DeployBundle` has no `source_map` module type).
- `templates/github-actions` assumes `sb verify` and `sb test` (other CLI sub-front).
