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
- Application lifecycle: register phase for all providers (they may register more), then config validation, then boot phase in order; `boot()` idempotent and concurrency-safe (one shared promise); `booted` true only at the end; same provider/name twice is a no-op; `register` after boot → `invalid_state`; a failing provider is logged (`app.boot_failed`) and fails that `boot()`; the next `boot()` retries, resuming where it stopped — providers whose register/boot already succeeded are not run again, so no binding or listener doubles (AUD-35).
- Config (`ConfigRepository`, `defineConfig(key, schema, defaults)`, `registerConfig(app, …sections)`): raw values deep-merged over defaults(env), validated with zod at boot; invalid → `AppError('internal', 'errors.config.invalid', { path, issue })` with every bad path in `errors`. `get('a.b')` (throws `errors.config.missing` naming the path), `has`, `section()`; validated values frozen; no prototype lookups.
- EventBus (`Events`): ordered, awaited listeners; a throwing/rejecting listener is logged as `events.listener_failed` and the rest run; `on` returns an idempotent unsubscribe; snapshot per emit.
- Translator (`createTranslator`, `interpolate`, `coreMessages`): es/en core messages (every error code), `{param}` interpolation, fallback `es-MX → es → en → key`, `withLocale` shares the catalog, `add`.
- `systemClock`, `fakeClock(date)` (`set`, `advance`, returns copies).
- `createLogger({ level, context, clock, sink, redact })`: one JSON object per line to `console.log/warn/error`, reserved fields can't be overwritten by context, Errors/bigints/cycles serialized, `child(context)`. **Secrets redacted by default** (SEC-003, AUD-37): a key is split into words (camelCase, snake, kebab, dots, acronyms) and matched against a secret-word list — password variants, token(s), secret(s), jwt, credential(s), otp, pin, auth/authorization, bearer, cookie(s), csrf/xsrf, signature/sig, and the pairs api key, private key, secret key, access key, session id (`isSecretKey`, `secretKind`, `SECRET_KEY_PATTERN.test`) — at any depth it becomes `[REDACTED]`. Inside any string: `Bearer|Basic <credential>`, `Cookie:` headers, URL userinfo (`postgres://u:[REDACTED]@h`), query params named `…token|key|secret|password|credential|signature|sig|code|otp|jwt=` and `"<secret key>": value` pairs of JSON (also escaped JSON). One deliberate exception: a key whose only secret word is `token`/`tokens` holding a NUMBER stays visible (`tokens: 3`, `max_tokens` are counts); its strings, arrays and objects are redacted, and numeric `pin`/`otp` are redacted. `redact` only extends the defaults, it cannot disable them. The negative corpus is `src/logger-redaction.test.ts`.
- `deepMerge` is safe on untrusted JSON (SEC-002): drops `__proto__`/`constructor`/`prototype` at every depth, reads only own keys, writes with `defineProperty`; section keys naming them are rejected.
- `AppErrorShape.errors` format documented in `contracts.ts` (integrator decision, option 1): `key?param=value&…`, URI-encoded; config errors use it (`errors.config.invalid?path=…&issue=…`).
- `ok/err/AppError/STATUS/token/notImplemented` unchanged (moved to `src/errors.ts`, re-exported).

**Tested** — `src/*.test.ts` (vitest): every behaviour above, including failure cases (unbound token, cycles, failing factories, bad config at boot and late, missing paths, duplicate sections, throwing listeners, failing providers, late registration, invalid fake dates, prototype keys in merged JSON, every secret kind in logs). Red-team tests `security/tests/core/*` (SEC-002, SEC-003) pass as `it`.

**Design decisions taken without the owner** (safest option, per CONTRIBUTING.md)
- Registering after `boot()` throws `invalid_state` instead of late-booting (the contract's `register` is sync).
- A failed `boot()` is retried by the next call (AUD-35): a transient failure (a binding, a fetch) must not poison a Worker isolate. Only the provider that failed and those after it run again.
- Logger redaction cannot be turned off; only extended. Repeated (non-cyclic) references to the same object are logged as `[Circular]` (safe, slightly lossy).
- `config.get(path)` throws on a missing path (fail loudly) instead of returning `undefined`; use `has`.

**Left (out of scope for v1)** — coverage reporting (`@vitest/coverage-v8` not installed); wildcard events; deferred providers.

TERMINADO 2026-11-28
