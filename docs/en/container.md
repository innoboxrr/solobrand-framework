---
title: Container and providers
outline: deep
---

# Container and providers

The service container is how the pieces of a SoloBrand app find each other. Instead of
importing a database or a mailer directly, code asks the container for it by **token**; a
**service provider** decides, once, what each token resolves to. It is Laravel's container
and providers, typed.

## Bindings

The `Application` is a container. You bind a token in one of three ways:

```ts
import { token } from '@solobrand/core';

interface Mailer { send(to: string): Promise<void> }
const MailerToken = token<Mailer>('mail.mailer');

app.bind(MailerToken, (c) => new SmtpMailer());        // a new instance on every make()
app.singleton(MailerToken, (c) => new SmtpMailer());   // one instance per container
app.instance(MailerToken, existingMailer);             // an already-built value
```

A factory receives the container, so it can resolve what it depends on:

```ts
import { dbTokens } from '@solobrand/db';

app.singleton(InvoiceNumbers, (c) => new InvoiceNumbers(c.make(dbTokens.database)));
```

### Scopes

`container.scope()` creates a **child container**. It sees its parent's bindings, but its own
singletons are its own. The HTTP kernel creates one per request (`ctx.container`), which is
what makes request-scoped singletons die with the request.

- A singleton bound on the **parent** is shared by every scope and is built with the parent,
  so it never sees request data.
- A singleton bound on a **scope** lives only in that scope.
- A `bind` on the parent resolved from a scope is built with the scope.

```ts
const request = app.scope();
request.instance(CurrentTenant, tenant);   // only this request sees it
```

## Resolving

```ts
const mailer = app.make(MailerToken);         // Mailer, typed by the token
if (app.has(MailerToken)) { /* … */ }
```

Inside a request, resolve from the request container:

```ts
async handle(ctx: HttpContext) {
  const db = ctx.container.make(dbTokens.database);
  // …
}
```

`make()` of a token nothing is bound to throws `AppError('internal')` with the key
`errors.container.unbound`, naming the token. A circular dependency throws
`errors.container.circular` with the path of tokens. Both are bugs in app code and surface at
once.

## Tokens

A token is a typed key: `token<T>('name')` returns a `Token<T>`, a unique symbol that carries
its type, so `make()` returns `T` without a cast. Two calls with the same name are **two
different tokens**; export a token from one module and import it wherever you need it.

The framework's well-known tokens:

| Token | Resolves to |
|---|---|
| `tokens.app`, `tokens.config`, `tokens.events`, `tokens.i18n`, `tokens.clock`, `tokens.logger` (`@solobrand/core`) | the application and its core services |
| `httpTokens.context`, `httpTokens.router` (`@solobrand/http`) | the current `HttpContext` and the router, per request |
| `validatorToken` (`@solobrand/http`), the same symbol as `validationTokens.validator` | the `Validator` FormRequests use |
| `dbTokens.database`, `dbTokens.migrator` (`@solobrand/db`) | the D1 `Database` and the `Migrator` |
| `authTokens.config`, `.hasher`, `.sessions`, `.tokens`, `.accounts`, `.gate`, `.mailer` (`@solobrand/auth`) | the auth services |
| `storageToken` (`@solobrand/storage`) | the app's `Storage` |
| `platformToken` (`@solobrand/platform`) | the `PlatformClient` |

The application also exposes its core services directly: `app.config`, `app.env`,
`app.events`, `app.i18n`, `app.clock` and `app.logger`.

## Service providers

A provider is an object with a `name`, a `register(app)` and an optional `boot(app)`. The app
template ships four, listed in order in `bootstrap/app.ts`:

```ts
export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(),   // binds dbTokens.database (env.DB) and storageToken (env.FILES)
    authProvider(),                  // @solobrand/auth: everything in authTokens, /auth, middleware
    new AuthServiceProvider(),       // registers the generated policies on the gate
    new AppServiceProvider(),        // yours
  ];
}
```

`AppServiceProvider` is yours to fill in:

```ts
import type { Application, ServiceProvider } from '@solobrand/core';

export class AppServiceProvider implements ServiceProvider {
  readonly name = 'app';

  register(app: Application): void {
    app.singleton(InvoiceNumbers, (c) => new InvoiceNumbers(c.make(dbTokens.database)));
  }

  boot(app: Application): void {
    app.events.on('auth.registered', async (payload) => {
      // …
    });
  }
}
```

The application is created with `createApplication`:

```ts
import { createApplication } from '@solobrand/core';

const app = createApplication({
  env,                         // the Worker env
  providers: providers(),
  sections: configSections,    // config sections validated at boot
  messages,                    // { es: {...}, en: {...} } on top of core's
  locale: 'es',
  config: { app: { name: 'shop' } }, // raw values merged over the sections' defaults
});
```

`clock` and `logger` are optional too; by default the app uses the system clock and a JSON
logger that redacts secrets.

## Register and boot

The rule is Laravel's: **`register()` only binds; `boot()` may use what others bound.** The
application runs every provider's `register()` first, then validates configuration, then runs
every `boot()` in order:

```ts
await app.boot();    // register (all) → validate config → boot (all); idempotent
app.booted;          // true only once every boot() has finished
```

- Registering the same provider, or two with the same `name`, is a no-op.
- A provider may register more providers during `register()`.
- Calling `app.register()` after the boot throws `invalid_state`.
- A provider that throws is logged (`app.boot_failed`) and the boot fails; a failed `boot()`
  rejects the same way on every later call of that application.

In an app, the kernel calls `app.boot()` for you on the first request; see
[Request lifecycle](./lifecycle#providers-boot).
