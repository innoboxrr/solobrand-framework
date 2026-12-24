# @solobrand/cli · `sb build` (F5 build sub-front)

Files: `src/bundle/**` (the engine), `src/commands/build/**` (`buildCommand`),
`src/commands/deploy/**` (`deployCommand`, which says SoloBrand deploys). Both are
registered in `src/registry.ts`.

## `sb build [--entry <file>]`

Writes `.solobrand/build/`:

| Path | What |
|---|---|
| `bundle.json` | the frozen `DeployBundle` |
| `build-info.json` | `{ fingerprint, builtAt }`: sha256 of the app sources, for the stale check (sidecar, not part of `DeployBundle`) |
| `modules/*` | the Worker: esbuild, `platform: neutral`, ESM, conditions `workerd`/`worker`/`browser` (as wrangler), `es2022`, minified, code splitting (dynamic `import()` → chunks), external `.map` source maps, moved to `.solobrand/sourcemaps/` (outside the build: every file in `modules/` is a declared module). Main is `index.js`, first in `modules`. `cloudflare:*` and `node:*` stay external. |
| `assets/*` | `web/` built with Vite (only if `web/index.html` exists; the app's `vite.config` applies) |

- **Entry:** `--entry`, else package.json `"solobrand": { "main": … }`, else the first of
  `src/worker.ts`, `app/worker.ts`, `worker.ts`, `src/index.ts`.
- **App:** `app` in `app.json`, else package.json `name` without scope.
- **framework:** `@solobrand/core@<installed version>`.
- **Assets manifest:** `"/path" → { hash, size }`, hash = first 32 hex of sha256 over the bytes.
  Symlinks / odd names in the output are refused (nothing outside the build ships).
- **Migrations:** the first of `database/index.ts` (the template's `allMigrations`: auth tables +
  the app's) and `database/migrations/index.ts` is bundled for Node and imported. It exports
  `allMigrations`, or `migrations` (then `authMigrations` from `@solobrand/auth` goes first when the
  app depends on it; the same object listed twice counts once, two objects with one name are an error).
  Sorted by name like the Migrator, then each `up()` runs on `createSchema(state)` from the app's
  installed `@solobrand/db` (the CLI's own `@solobrand/db` when the app has none), carrying the state forward (table rebuilds know the columns). Pure: no database.
  The bundle carries **every** migration; the deployer applies those its `_migrations` ledger lacks.
- **assetsConfig:** `{ not_found_handling: 'single-page-application', run_worker_first }`: `assets.run_worker_first` of the app's `wrangler.jsonc`, which may add routes to `['/api/*', '/auth/*', '!/auth/reset-password', '!/auth/verify-email']` but never drop one (the build stops); without it, that list. The build adds `/assets/*` and takes out by
  name each file it made, up to 90 rules of Cloudflare's 100 (`rulesForFiles`, P24-310): those cost no invocation, one this version lacks is a 404
  (`builtFile`, @solobrand/http), and `recover.ts` loads the page again.
- **Limits (before bundle.json is written):** ≤ 100 000 asset files, ≤ 25 MiB each, ≤ 64 MiB of code.
  The build dir is wiped first, so a failed build never leaves a deployable bundle.

## `sb deploy`

Uploads nothing since 0.1.49: SoloBrand deploys the app (a push to main once its checks pass, or the Studio). The command says so and exits 1. `verifyBuild` and `parseBundle` still read a build back and check it.

## Status

**TERMINADO 2026-11-28.**

**Implemented:** everything above; `buildCommand`, `deployCommand` (`makeDeployCommand({ env, fetch })`
for tests), `createViteBuilder(overrides)`; es/en messages (`bundleMessages`, `cli.build.*`,
`cli.deploy.*`); the GitHub Actions template, hardened per SEC-010.

**Tested** (54 tests; `npm run coverage` green):
- `template.test.ts`: **`sb build` over `templates/app`** as `sb new` leaves it (placeholders filled,
  repo `node_modules` linked like `golden/run.mjs`): `bundle.json` passes the runtime DeployBundle check
  and `expectTypeOf(...).toEqualTypeOf<DeployBundle>()`; the kernel bundled as ESM with the framework
  inside and no `node:` imports; the React web built by Vite (index.html, favicon, `_headers`, JS, CSS),
  every hash = sha256[0:32] of the bytes; the auth tables' SQL (users, sessions, api_tokens) from
  `allMigrations` in name order; `verifyBuild` reads it back.
- `build.test.ts` over `__fixtures__/app` (real esbuild + Vite): shape and default `assetsConfig`;
  minified ESM chunks + maps; the bundled Worker serves a request; byte-exact manifest; migrations SQL
  with state carried forward (CREATE then ALTER); auth ordering/dedupe; invalid migrations fail with the
  db key; each Cloudflare limit; symlink refusal; entry/app-name resolution; fingerprint.
- `deploy.test.ts` — security: no token / no URL → no request; http (except localhost) and
  credential URLs refused; stale build refused; six tampered-path bundles refused with zero requests;
  strict shape (unknown keys, bad hashes/sizes, bad migrations, bad assetsConfig, duplicate modules);
  an asset changed after the build refused; a symlink planted in the build (a module, or the whole
  `assets/` dir) pointing outside is refused even with an untouched bundle.json; app slug validated before it goes in the URL; token absent
  from rejection, network and command output; `redirect: 'error'`; validate-only and `--dry-run`.
- `workflow.test.ts` (SEC-010 for the app deploy job): actions pinned to SHAs, `npm ci --ignore-scripts`,
  no persisted credentials, `contents: read`, the deploy secret only in the deploy step on main pushes.

**Left:**
- `@solobrand/react` does not export its components yet (F6): the template test aliases a tiny shim
  for exactly the names the template imports, and switches to the real package by itself once its
  dist exports them.
- Template (not mine): `web/postcss.config.js` uses `tailwindcss: {}`, which finds `tailwind.config`
  from `process.cwd()`. `sb build` runs from the app root, so Tailwind misses `web/tailwind.config.ts`
  and emits no utility classes. Fix: `tailwindcss: { config: new URL('./tailwind.config.ts', import.meta.url).pathname }`
  (or the same with `__dirname`).
- Source maps are not uploaded (`DeployBundle` has no `source_map` module type).
- The workflow assumes `sb verify` and `sb test` (commands sub-front).
