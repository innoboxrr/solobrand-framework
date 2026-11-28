---
title: Installation
---

# Installation

You develop a SoloBrand app on your own machine with Wrangler's local runtime and a local D1
database, and you deploy it to SoloBrand, which creates the app's own D1 database and R2 bucket.

## Requirements

- **Node.js 22** or newer (the template's `engines` field is `>=22`; the test helpers use `node:sqlite`, which Node 20 does not have).
- **npm**.
- **Wrangler** comes as a dev dependency of every app; you do not install it globally.

You do not need a Cloudflare account to develop locally. To deploy you need a SoloBrand
account and a deploy token; see [Deploying to SoloBrand](./deployment).

## Create an app <Badge type="warning" text="under construction" />

`sb new` is not implemented yet and the packages are not on npm yet; the template it will copy
lives in the framework repository at `templates/app/`.

```bash
npx @solobrand/cli new my-app
cd my-app
```

`sb new` copies the template, fills in its placeholders (`{{app_name}}`, `{{app_title}}`,
`{{framework_version}}`) and installs the dependencies. The new app already passes its own
tests: registration, login, logout, password reset, CSRF and the secure headers are wired before
you write a line.

## Run it locally

```bash
npm run dev        # sb dev: Worker + local D1 + Vite, on http://localhost:8787
npm test           # sb test
```

Every app ships these `package.json` scripts, each an alias for an `sb` command:

```bash
npm run generate   # sb generate: app.json → code
npm run verify     # sb verify && sb guard
npm run migrate    # sb migrate
npm run build      # sb build: the deploy bundle
npm run deploy     # sb deploy
npm run typecheck  # tsc for the Worker and for web/
```

### Vars and secrets

Non-secret settings are Worker **vars**, kept in `wrangler.jsonc` for local development:

```json
{
  "vars": {
    "APP_URL": "http://localhost:8787",
    "APP_LOCALE": "es",
    "APP_DEBUG": "true"
  }
}
```

Secrets never go there. Locally they go in `.dev.vars` (copy `.dev.vars.example`; never commit
it). The one every app needs is `APP_KEY`: 32 random bytes in base64url (43+ characters), used to sign file URLs. A placeholder
or a typed sentence is refused.

```bash
cp .dev.vars.example .dev.vars
openssl rand -base64 48   # paste the output as APP_KEY in .dev.vars
```

::: tip APP_KEY must be random
`.dev.vars.example` holds `APP_KEY=CHANGE_ME`, which the app refuses on purpose: the key must be
32 random bytes in base64url. Generate one with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.
A weak or placeholder key stops file storage with `app.errors.app_key_missing`.
:::

The D1 binding `DB` and the R2 binding `FILES` are declared in `wrangler.jsonc` for local use.
On deploy SoloBrand binds the app's real database and bucket under the same names. Every var is
described in [Configuration](./configuration).

## Next steps

1. Read [Directory structure](./structure) to see where everything lives.
2. Add a model to `app.json` and run `npx sb generate`; see [The generator and app.json](./generator).
3. Run `npm test`: the generated tests already cover the security of every action.
4. Write your logic inside the huecos, then run `npx sb verify && npx sb guard` before you commit.
