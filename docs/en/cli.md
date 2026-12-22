---
title: CLI (`sb`)
outline: deep
---

# CLI (`sb`)

`sb` is the command line of a SoloBrand app, in the spirit of Laravel's Artisan: it creates the app, generates code from `app.json`, checks that generated code is untouched, runs the local Worker and the tests, migrates, builds the deploy bundle and deploys it.

Every command returns an exit code you can rely on in scripts and CI:

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | Findings or failure (a check found something, a build failed) |
| `2` | Misuse (unknown command, bad arguments) |

## Installing

`@solobrand/cli` is a development dependency of every app created by `sb new`, and it installs the `sb` binary. Inside an app, run it through `npx` or the package scripts:

```bash
npx sb build
```

The template's `package.json` maps the everyday commands to scripts:

```json
"scripts": {
  "dev": "sb dev",
  "test": "sb test",
  "build": "sb build",
  "generate": "sb generate",
  "migrate": "sb migrate",
  "verify": "sb verify && sb guard"
}
```

To create a new app, run the CLI straight from npm:

```bash
npx @solobrand/cli new my-app
```

<Badge type="warning" text="under construction" /> Only `sb build` is fully documented here today; the command registry and the other commands below are being built. Their behaviour is the one the frozen contract describes.

## Every command

### `sb new <name>` <Badge type="warning" text="under construction" />

Creates a working app from the template, authentication included; the new app passes its own tests out of the box. See [Installation](./installation) and [Directory structure](./structure).

### `sb make:<piece> <Name>` <Badge type="warning" text="under construction" />

Writes a new, hand-owned file from a stub: `make:model`, `make:request`, `make:policy`, `make:migration`, `make:provider`, `make:middleware` and `make:test`.

```bash
npx sb make:request SendInvoice
npx sb make:middleware JsonOnly
```

Routes, requests and policies written by hand carry `// @a-mano`, so `sb audit` accepts them. See [The generator](./generator).

### `sb generate` <Badge type="warning" text="under construction" />

Turns `app.json` into code: migration, model, FormRequests, policy, routes, factory and tests per model, keeping the code inside your huecos. Alias: `sb import`. The engine is implemented; see [The generator and app.json](./generator).

### `sb scopes` <Badge type="warning" text="under construction" />

The actions no assistant connected to the app can see, because they declare no scope, with the default each would get. `sb scopes --write` declares them in `app.json`; then run `sb generate`. See [Actions](./actions).

### `sb verify` <Badge type="warning" text="under construction" />

Reports missing generated files, an invalid `app.json` (with its JSON path and line) and a stale tree (`app.json` changed but was not regenerated). Exit code 1 when it finds anything.

### `sb guard` <Badge type="warning" text="under construction" />

Reports generated files edited outside their huecos, with the first line that differs, and huecos the skeleton does not have.

### `sb audit` <Badge type="warning" text="under construction" />

Reports files in `app/routes`, `app/http/requests` and `app/policies` that the manifest does not know and that are not marked `// @a-mano`.

### `sb fix` <Badge type="warning" text="under construction" />

Regenerates the skeletons from `app.json`, keeping every hueco's code, and lists what it fixed and what remains.

### `sb adopt <file…>` / `sb adopt --edited`

Makes a generated file you edited outside its huecos the app's (ownership@1, since 0.1.51): `sb guard` stops reporting it, the semantic checks of `sb verify` judge it as errors, and `sb upgrade` will merge the framework's changes into it. It writes the framework's text to `.solobrand/base/<file>` and turns the file's manifest entry into `adopted`; commit both with the edit. It refuses, writing nothing, a protected path (`.github/**`, the manifest, `src/worker.ts`, secrets), a file the generator does not write, or an app.json that changed since the last `sb generate`. `--edited` adopts every generated file edited outside its huecos. The same function is exported as `adopt(fs, root, paths)` of `@solobrand/generator` for the Studio.

Since 0.1.54, when the framework changes what it generates for an adopted file, `sb generate` (and so `sb upgrade`) merges that change into the app's text by lines, like diff3: what only one side changed merges by itself. Different changes to the same lines leave the file as it is, write the merge with conflict markers to `.solobrand/merges/<file>`, and `sb verify` reports `merge_pending` until you leave the file as it should be (copy what you want from the merge) and run `sb resolve <file>` (since 0.1.55; `resolve(fs, root, paths)` for the Studio): the file as it is becomes the answer, its base moves to what the framework generates now and the merge is deleted, so the same change is not merged again. It refuses a file that still has conflict markers, is not adopted or has no waiting merge. A file left exactly as the framework's version also closes on the next `sb generate`.

### `sb dev` <Badge type="warning" text="under construction" />

Builds `web/` with the same Vite build as `sb build` into the folder `wrangler.jsonc` serves (`assets.directory`, `web/dist` in the template), then runs the Worker locally with a local D1 (`wrangler dev`, version 4 or later) on `http://localhost:8787`. The frontend is built once per run: run `sb dev` again to see frontend changes. It refuses an `assets.directory` that is not a build folder inside the app (Vite empties it first). It also writes a `.dev.vars` with a random `APP_KEY` when there is none.

### `sb migrate` <Badge type="warning" text="under construction" />

Applies pending migrations. `--rollback` undoes the last batch; `--pretend` prints the SQL that would run, without running it (the migrator's `pending()`). See [Migrations](./database/migrations).

```bash
npx sb migrate
npx sb migrate --pretend
npx sb migrate --rollback
```

### `sb test` <Badge type="warning" text="under construction" />

Runs the app's tests against the real kernel, with a fresh D1 per test. See [Testing](./testing).

### `sb build`

Writes the deploy bundle to `.solobrand/build/`: the Worker modules (esbuild, ESM, minified, split into chunks), the frontend built with Vite (when `web/index.html` exists), and every migration compiled to SQL.

```bash
npx sb build
npx sb build --entry src/worker.ts
```

| Flag | Meaning |
|---|---|
| `--entry <file>` | The Worker entry. Otherwise `"solobrand": { "main": … }` in `package.json`, else the first of `src/worker.ts`, `app/worker.ts`, `worker.ts`, `src/index.ts`. |
| `--worker-sha256 <hex>` | Since 0.1.64 (P24-240). The approved `src/worker.ts`'s sha256 (of the file with LF line ends), given by whoever does not run the app's code (SoloBrand's verdict, the clean build job). The entry must then be `src/worker.ts` and hash to it; otherwise exit 1 (`cli.build.worker_mismatch`) and nothing is built. Without it, `sb build` builds as before. |
| `--preview` | Since 0.1.65 (P24-212), the Studio's preview build, never production: every native element of the app's own JSX gets `data-sb-src="<path>:<line>:<column>"` (1-based, from the app's root; not node_modules), and a runtime posts `{ type: 'solobrand:studio:reveal', path, line, column, tag }` to the parent frame on Alt+click, at the origin of `document.referrer` only. Reads JSX with the app's `typescript`. A build without it has neither. |

The build directory is wiped first, so a failed build never leaves a deployable bundle. Bundle layout and limits: [Deploying to SoloBrand](./deployment).

### `sb deploy`

Uploads nothing since 0.1.49: SoloBrand deploys the app (a push to main once its checks pass, or the Studio). The command says so and exits 1. See [Deploying to SoloBrand](./deployment).

### `sb add <package>` <Badge type="warning" text="under construction" />

Installs an `@solobrand/*` package and runs its installer.

### `sb outdated` <Badge type="warning" text="under construction" />

Like `composer outdated`: lists the `@solobrand/*` versions available. See [Upgrading](./upgrading).

### `sb upgrade` <Badge type="warning" text="under construction" />

Like `composer update`: installs the new version and runs the codemods of every version in between. See [Upgrading](./upgrading).

### `sb doctor` <Badge type="warning" text="under construction" />

Checks the environment: Node, wrangler, package versions, the manifest and the secrets the app needs.
