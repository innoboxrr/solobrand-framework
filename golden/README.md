# Golden test (F5)

The whole framework, end to end, the way a user meets it: the app template, the local
`@solobrand/*` packages, `sb generate` on a real spec ([`reservas.app.json`](./reservas.app.json):
services and bookings, owner policies, public actions, scopes, CRM events, soft deletes), then
typecheck and the app's own tests.

```bash
npm --prefix golden run golden          # builds the packages first
npm --prefix golden run golden:fast     # --skip-build
node golden/run.mjs --keep --only=generate,verify   # keep the temp app to inspect it
```

| Step | What | Needs |
|---|---|---|
| `build` | `npm run build` at the root; every package has `dist/index.js` | |
| `stubs` | INFO: which packages still have `notImplemented()` stubs, and of which front | |
| `template` | copies `templates/app` to a temp dir, fills `{{app_name}}` `{{app_title}}` `{{framework_version}}`, fails on any placeholder left | |
| `link` | `node_modules` → the repo's (workspace links `@solobrand/*` → `packages/*`); lists app deps the repo lacks | template |
| `typecheck:new` · `test:new` | the app exactly as `sb new` leaves it (auth only): `tsc` + its tests | link |
| `web:new` | `tsc -p web` | link |
| `generate` | `app.json` ← the spec, `sb generate`; a manifest and the indexes must exist | link |
| `verify` | `sb verify`, `sb guard`, `sb audit` on fresh output: zero findings | generate |
| `typecheck` · `test` · `web` | the same after generating | generate |

Every step prints `PASS`/`FAIL`/`SKIP (needs …)`. A failure prints a **blame** line — the
package or front at fault — and the relevant output:

- a `notImplemented('F2 db')` reached at runtime → `F2 db not implemented yet (@solobrand/db)`;
- `Module '"@solobrand/react"' has no exported member 'LoginPage'` → `@solobrand/react (missing export LoginPage)`;
- a type error in a file listed in the manifest → `@solobrand/generator (generated file)`; in any other app file → `templates/app`;
- a missing third-party module or its types → `missing dependency …`.

A machine-readable report goes to `golden/.out/report.json`. Exit code 0 only if nothing failed.
The temp app is kept on failure (path printed) for inspection.

## For the integrator

- **npm script**: please add `"golden": "node ../../golden/run.mjs"` to `packages/cli/package.json`
  (root `npm run golden` already calls `npm run -w @solobrand/cli golden --if-present`), or point
  the root script straight at `node golden/run.mjs`. Not done here: those files are not F5-golden's.
- **CI**: run `node golden/run.mjs` after `npm test`.
- **Web deps**: `web:new`/`web` need the app's frontend deps resolvable from the repo's
  `node_modules`: `react-router-dom`, `@types/react`, `@types/react-dom`, `tailwindcss`,
  `vite` (present), `@vitejs/plugin-react`. Add them as root devDependencies (or to
  `@solobrand/react`'s dev deps) when F6 lands.
- **`sb` contract the golden assumes**: `node packages/cli/dist/bin.js <cmd>` run with `cwd` = the
  app; `generate` reads `./app.json` and writes `.solobrand/manifest.json`; `verify`/`guard`/`audit`
  exit 0 with no findings.

## Template notes (templates/app) — what the other fronts must match

- `app/kernel.ts` exports `kernel(env): Kernel` (what the generator's `tests/support.ts` imports).
  It wires `authRoutes`, `app/routes/api.ts` (hand-written, `// @a-mano`) and the generated
  `registerRoutes`; global middleware `secure-headers` → `cors` (only when origins are configured) →
  `auth.cookies` → `auth.csrf`.
- Generated files the template ships empty, byte-compatible with the generator's output for zero
  models: `app/routes/index.ts`, `app/policies/index.ts`, `database/migrations/index.ts`,
  `web/src/modules/index.ts`.
- **All migrations** = `database/index.ts` → `allMigrations` (`authMigrations` + the app's).
  `sb migrate`/`sb build` should read that. The template ships its own `tests/support.ts` (a `once`
  file, so the generator skips it) because the generator's version passes only the app's
  migrations, without the auth tables its `createUser` needs — F4 may want to fix that.
- `web/src/modules/types.ts` defines `AppModule` (`name`, `label` key, `routes[]`, `hidden?`); the
  React generator should emit `modules/index.ts` as `export const modules: readonly AppModule[]`.
- The auth mails link to `/auth/reset-password` and `/auth/verify-email` (GET): they are SPA pages,
  excluded from `run_worker_first` in `wrangler.jsonc` and from the Vite dev proxy. `sb build`'s
  `assetsConfig.run_worker_first` should carry the same list.
- `.gitignore` is a dotfile: if the CLI ships the template inside its npm package, npm drops it —
  copy it as `gitignore` and rename on `sb new`.
- Placeholders: `{{app_name}}`, `{{app_title}}`, `{{framework_version}}` (in `package.json`, `app.json`,
  `wrangler.jsonc`, `config/app.ts`, `lang/*.json`, `web/index.html`, the manifest, README).

## Status

**Implemented**
- `templates/app`: `app.json` (auth on, no models), `src/worker.ts`, `bootstrap/app.ts`,
  `config/{app,auth,cors,database}.ts` (zod, validated at boot: https-only URL except localhost,
  exact CORS origins, binding names), `app/kernel.ts`, providers (`Database`, `Auth`, `App`),
  `app/routes/{api,index}.ts`, `app/http/middleware/` (example `json-only`), `app/policies/`,
  `app/services/`, `database/` (empty + auth from the provider), `lang/{es,en}.json`, `web/`
  (Vite + React + `@solobrand/react` AuthProvider/RequireAuth and account pages, login / register /
  forgot / reset / verify routes, dashboard placeholder, modules hook, Tailwind with light/dark via
  CSS variables, `_headers` with a strict CSP), `tests/` (auth smoke + config + lang),
  `wrangler.jsonc` (DB, FILES, ASSETS), `.solobrand/manifest.json`, `package.json` (`sb` scripts,
  `{{framework_version}}` pins), `.gitignore`, `.dev.vars.example`, README, `AGENTS.md` / `CLAUDE.md`.
- `golden/run.mjs` with step-by-step PASS/FAIL, blame per package/front, JSON report.

**Tested** (golden run, 2026-11-28, against `main`): `template`, `link`, `typecheck:new` PASS;
`test:new` 4/14 pass (config: boot, https refusal, CORS refusal; lang parity) — the 10 auth smoke
tests stop at `F2 db not implemented yet` (`createMigrator`); `web:new` blocked by `@solobrand/react`
exports (F6) and missing web deps; `generate` blocked by `@solobrand/cli` (no `bin.js`).

**Left**
- Re-run once db, react, cli and the generator land; the auth smoke tests have not run green yet
  (security cases covered: 401 for guests, session isolation between browsers, no enumeration on
  forgot-password, 419 on a forged CSRF token, 422 on a short password, secure headers, no CORS by
  default).
- The npm script and CI hook above (integrator).
