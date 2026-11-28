# @solobrand/core

Container, service providers, validated config, Result/AppError, events, i18n.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Uso

```ts
import { createApplication, defineConfig, registerConfig, token, tokens } from '@solobrand/core';
import { z } from 'zod';

const mail = defineConfig('mail', z.object({ from: z.string().email() }), (env) => ({ from: String(env.MAIL_FROM) }));
const Mailer = token<{ send(to: string): Promise<void> }>('mail.mailer');

const app = createApplication({
  env,                       // Worker env
  config: { app: { name: 'Shop' } },
  locale: 'es',
  providers: [{
    name: 'mail',
    register: (a) => { registerConfig(a, mail); a.singleton(Mailer, (c) => makeMailer(c.make(tokens.config).get('mail.from'))); },
    boot: (a) => { a.events.on('user.registered', (u: { email: string }) => a.make(Mailer).send(u.email)); },
  }],
});
await app.boot();            // register (all) → validate config → boot (all); idempotent
const request = app.scope(); // per-request container: its singletons are its own
```

## Status

**Implemented**
- `createApplication(options)` — `env`, `providers`, `config`, `locale`, plus (new, optional) `sections`, `messages`, `clock`, `logger`. Binds `app/config/events/i18n/clock/logger` under `tokens`.
- Container (`ServiceContainer`, `createContainer`): `bind` / `singleton` / `instance` / `make` / `has` / `scope`. Unbound `make` → `AppError('internal', 'errors.container.unbound', { token })`. Circular dependencies → `errors.container.circular` with the path. A parent singleton is shared by scopes and built with the parent (never sees request data); scope singletons are per scope; a parent `bind` resolved from a scope gets the scope.
- Application lifecycle: register phase for all providers (they may register more), then config validation, then boot phase in order; `boot()` idempotent and concurrency-safe (one shared promise); `booted` true only at the end; same provider/name twice is a no-op; `register` after boot → `invalid_state`; a failing provider is logged (`app.boot_failed`) and the boot stays failed.
- Config (`ConfigRepository`, `defineConfig(key, schema, defaults)`, `registerConfig(app, …sections)`): raw values deep-merged over defaults(env), validated with zod at boot; invalid → `AppError('internal', 'errors.config.invalid', { path, issue })` with every bad path in `errors`. `get('a.b')` (throws `errors.config.missing` naming the path), `has`, `section()`; validated values frozen; no prototype lookups.
- EventBus (`Events`): ordered, awaited listeners; a throwing/rejecting listener is logged as `events.listener_failed` and the rest run; `on` returns an idempotent unsubscribe; snapshot per emit.
- Translator (`createTranslator`, `interpolate`, `coreMessages`): es/en core messages (every error code), `{param}` interpolation, fallback `es-MX → es → en → key`, `withLocale` shares the catalog, `add`.
- `systemClock`, `fakeClock(date)` (`set`, `advance`, returns copies).
- `createLogger({ level, context, clock, sink })`: one JSON object per line to `console.log/warn/error`, reserved fields can't be overwritten by context, Errors/bigints/cycles serialized, `child(context)`.
- `ok/err/AppError/STATUS/token/notImplemented` unchanged (moved to `src/errors.ts`, re-exported).

**Tested** — `src/*.test.ts` (vitest): every behaviour above, including failure cases (unbound token, cycles, failing factories, bad config at boot and late, missing paths, duplicate sections, throwing listeners, failing providers, late registration, invalid fake dates).

**Left** — coverage reporting (`@vitest/coverage-v8` not installed); wildcard events; deferred providers.
