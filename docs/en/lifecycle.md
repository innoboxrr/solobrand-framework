---
title: Request lifecycle
outline: deep
---

# Request lifecycle

You can write a SoloBrand app without knowing how a request travels through it, but every
tool is easier to use once you do. This page follows one request from Cloudflare to your
`handle()` and back.

## Overview

```text
Cloudflare ─► src/worker.ts ─► kernel(env)          (once per isolate)
                                 │
                                 ▼
                          app.boot()                 (first request: register → config → boot)
                                 │
                                 ▼
                 per request: app.scope()           (request container)
                                 │
       global middleware: secure-headers ► cors ► auth.cookies ► auth.csrf
                                 │
                                 ▼
                            router.match             (404 / 405 / OPTIONS / HEAD)
                                 │
                 group middleware ► route middleware ► throttle
                                 │
                                 ▼
          FormRequest: authorize ► body ► validate ► handle
                                 │
                                 ▼
                 { data } with status, or a rendered AppError
```

## Entry point

Cloudflare calls the default export of `src/worker.ts`. It builds the kernel with
`kernel(env)` from `app/kernel.ts` **once per isolate** and hands every request to its
`fetch(request, env, ctx)`. `app/kernel.ts` builds the application (`createApp(env)` in
`bootstrap/app.ts`) and passes it, with the routes and middleware, to `createKernel`:

```ts
import { createKernel, secureHeaders, type Kernel } from '@solobrand/http';
import { createApp } from '../bootstrap/app.js';
import { apiRoutes } from './routes/api.js';
import { registerRoutes } from './routes/index.js';

export function kernel(env: Record<string, unknown>): Kernel {
  const app = createApp(env);
  return createKernel({
    app,
    middleware: { 'secure-headers': secureHeaders() },
    global: ['secure-headers'],
    routes: (router) => {
      apiRoutes(router);      // yours
      registerRoutes(router); // generated from app.json
    },
  });
}
```

The template's real kernel also adds `cors` when `CORS_ORIGINS` is set; see
[Security](./security).

## Providers boot

On the **first** request, the kernel awaits `app.boot()`. Booting happens once and in three
steps:

1. **Register.** Every provider's `register(app)` runs, in order. Providers only bind things
   here, and may register more providers.
2. **Validate config.** Every config section is validated against its schema. A bad value
   fails the boot with its path (`app.url`), never halfway through a request.
3. **Boot.** Every provider's `boot(app)` runs, in order. Now a provider may use what others
   bound: register policies, listen to events, contribute routes.

`boot()` is idempotent and safe under concurrent requests (they share one promise). If the boot
fails, the request answers a logged 500 instead of running half-configured. The kernel calls
`app.boot()` again on the next request, but the application keeps its first outcome: a failed
boot rejects the same way on every call, so the app stays down until the isolate is replaced
(a fix and a new deploy). It never retries over a half-registered container. See
[Container and providers](./container).

## The HTTP kernel

Right after the boot, still on the first request, the kernel **builds** its routing table: the
app's routes, then routes that providers contributed through the kernel registry (the
`/auth` routes, for example), and every named middleware and limiter. An unknown middleware
name, a duplicate route or a name with two owners is a configuration error: every request is a
logged 500, and nothing is ever routed unguarded.

Then, for every request:

- A **request container** is created with `app.scope()`. Singletons bound in it die with the
  request. It holds the request's `HttpContext` (`httpTokens.context`) and the router
  (`httpTokens.router`).
- The **`HttpContext`** gives you `request`, `url`, `method`, `params`, `query`, `app`,
  `container`, `execution` (for `waitUntil`), `user`, `locals`, `body()` and `ip` — the
  client address from `CF-Connecting-IP`, never `X-Forwarded-For`.
- The **router** matches the method and path. No route → 404. The path exists with another
  method → 405 with `Allow`. `HEAD` runs the `GET` route without a body; `OPTIONS` answers 204
  with `Allow` (CORS preflights are answered earlier by `cors()`).

## Middleware

Middleware runs like an onion: **global** middleware wraps everything (routing included, so
even a 404 gets the security headers), then **group** middleware, then **route** middleware,
then the action.

```ts
import type { Middleware } from '@solobrand/http';

export const timing: Middleware = async (ctx, next) => {
  const started = Date.now();
  const response = await next();          // runs at most once
  response.headers.set('Server-Timing', `app;dur=${Date.now() - started}`);
  return response;
};
```

Whatever an inner step throws comes back from `next()` already rendered as a response, so an
outer middleware such as `secureHeaders` decorates errors too. See [Routing](./routing#middleware).

### The FormRequest

When the route's action is a `FormRequest` class, the kernel runs it in this order:

1. **`authorize(ctx)`** must return exactly `true`; anything else is a 403. It runs *before*
   validation, so an unauthorized caller cannot probe your rules (a `unique` rule, say).
2. **The body** is parsed once — JSON, urlencoded or multipart — counted on the stream against
   `maxBody` (1 MiB by default); past the limit the answer is 413. It is only read when the
   request has rules.
3. **`rules(ctx)`** are applied to the query string and the body together (body wins). A
   failure is a 422 with the fields at fault. Only fields that have rules reach the next step.
4. **`handle(ctx, input)`** receives the validated, frozen input.

See [FormRequests and validation](./validation).

## The response

Whatever `handle` returns becomes the response:

- **Data** is wrapped in the envelope `{ data }` with the request's `status` (200 by default,
  201 for store actions); a status of 204 sends an empty body.
- **A `Response`** passes through untouched.
- **An `AppError`** (thrown anywhere) becomes `{ data: null, message, errors? }` with the
  status of its code, its message translated from the `Accept-Language` header (`es` or `en`).
- **Anything else thrown** is a 500 with the `errors.internal` message. The error and its
  stack go to `app.logger`; nothing of them reaches the response.

```json
{ "data": { "id": 7, "title": "Hello" } }
```

On the way out, the global middleware decorates the response — security headers, CORS, the
session cookie. See [Responses and errors](./responses).
