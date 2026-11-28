---
title: Configuration
outline: deep
---

# Configuration

Configuration in SoloBrand is a set of **sections**, each with a zod schema and defaults, like
Laravel's `config/*.php` files with a type and a validator attached. Every section is
validated **once, at boot**: a bad value stops the app with its path, never halfway through a
request.

## Defining config

A section is declared with `defineConfig(key, schema, defaults)`. The defaults may be a plain
object or a function of the Worker `env`, which is how a section reads Worker vars:

```ts
// config/mail.ts
import { defineConfig } from '@solobrand/core';
import { z } from 'zod';

const schema = z.object({
  from: z.string().email(),
  replyTo: z.string().email().nullable(),
});

export type MailConfig = z.output<typeof schema>;

export const mailConfig = defineConfig('mail', schema, (env) => ({
  from: typeof env['MAIL_FROM'] === 'string' ? env['MAIL_FROM'] : 'hello@example.com',
  replyTo: null,
}));
```

Add it to the list in `config/index.ts` so it is validated with the others:

```ts
export const configSections: readonly ConfigSection[] = [appConfig, authConfig, corsConfig, databaseConfig, mailConfig];
```

A package or provider can add sections of its own from `register()` with
`registerConfig(app, ...sections)`:

```ts
import { registerConfig } from '@solobrand/core';

register(app: Application): void {
  registerConfig(app, mailConfig);
}
```

Section keys are plain dotted names; a key naming `__proto__`, `constructor` or `prototype` is
refused. Defining the same key twice with two different schemas throws
`errors.config.duplicate_section`.

### The template's sections

| Section | File | What it holds |
|---|---|---|
| `app` | `config/app.ts` | `name`, `title`, `url` (https, except localhost), `locale` (`es` / `en`), `debug` |
| `auth` | `config/auth.ts` | sessions, token scopes and TTL, password length, verification, reset, throttle; read by `authProvider()` |
| `cors` | `config/cors.ts` | `origins` (exact origins, empty by default), `credentials`, `maxAge` |
| `database` | `config/database.ts` | the D1 and R2 binding names: `binding` (`DB`) and `files` (`FILES`) |

## Validated config

At boot, for each section, the application deep-merges the raw values you passed to
`createApplication({ config })` over the section's `defaults(env)`, then parses the result with
the schema:

```ts
const app = createApplication({
  env,
  sections: configSections,
  config: { app: { title: 'My Shop' } },   // wins over the defaults
});
```

If any value fails, the boot fails with `AppError('internal', 'errors.config.invalid')`. Its
params name the first bad path and the issue, and its `errors` list every bad path:

```text
errors.config.invalid?path=app.url&issue=https_required
```

Validated values are **frozen**: nothing can change configuration while a request is running.
The merge is safe on untrusted JSON: `__proto__`, `constructor` and `prototype` keys are dropped
at every depth.

A section defined after the boot is validated the moment it is defined (or first read).

## Environment and secrets

Values come from the Worker's `env`: **vars** (non-secret) and **secrets**. Locally, vars live
in `wrangler.jsonc` and secrets in `.dev.vars`; on SoloBrand both are set in the app's settings.

| Name | Kind | Read by | Default |
|---|---|---|---|
| `APP_URL` | var | `app.url`, `auth.appUrl` | `http://localhost:8787` |
| `APP_LOCALE` | var | `app.locale` | `es` (anything but `en`) |
| `APP_DEBUG` | var | `app.debug` | `false` (only the string `"true"` turns it on) |
| `CORS_ORIGINS` | var | `cors.origins` (comma-separated) | none |
| `APP_KEY` | secret | file URL signing (`DatabaseServiceProvider`) | none: required, 32+ characters |

Read a raw binding or secret with `app.env`:

```ts
const key = app.env['APP_KEY'];
```

Never write secrets into `wrangler.jsonc` or into a config default, and never log them. The
framework's logger redacts keys that look like secrets (`password*`, `*token`, `*secret*`,
`authorization`, `cookie`, …) and `Bearer` / `Basic` credentials inside strings by default; you
can extend the list but not turn it off.

::: danger Test variables never go to production
`SOLOBRAND_TESTING` and `SOLOBRAND_TEST_KEY` enable the `actingAs()` test hook. Never set them on
a deployed app; see [Testing](./testing) and [Known pitfalls](./pitfalls).
:::

## Reading config

Read a whole section, typed by its schema, with `app.config.section()`:

```ts
import { appConfig } from '../config/index.js';

const { url, locale } = app.config.section(appConfig);
```

Or read one value by its dotted path:

```ts
app.config.get<string>('app.url');
app.config.has('mail.replyTo');
```

`get()` of a path that is not set **throws** `errors.config.missing`, naming the path, instead
of returning `undefined`. Use `has()` when a value is optional. Inside a request, the same
repository is `ctx.app.config`, or `ctx.container.make(tokens.config)`.
