---
title: Responses and errors
---

# Responses and errors

Every SoloBrand response uses one JSON envelope, the same one SoloBrand itself uses: `{ data, message?, errors?, meta? }`. Errors are values. A function that can fail returns a `Result`, and anything that reaches the kernel as an `AppError` is rendered as the envelope, translated, with the right status code. A stack trace never reaches the client.

## Responses

Most of the time you don't build a response at all. You return data from a FormRequest's `handle` and the kernel wraps it:

```ts
async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
  return { id: 7, title: input.title };   // → 200 {"data":{"id":7,"title":"…"}}
}
```

The status comes from the request's `status` property (200 by default; `201` for store actions). With `status = 204` the body is empty. A plain handler (a function route) is wrapped the same way, with status 200.

When you need control over the status, headers or body, return a `Response`. It passes through untouched, apart from what global middleware such as the secure headers adds:

```ts
async handle(ctx: HttpContext) {
  const pdf = await renderInvoice(ctx);
  return new Response(pdf, { headers: { 'content-type': 'application/pdf' } });
}
```

## JSON

`respond` from `@solobrand/http` builds an envelope response with a status and optional `message` and `meta`:

```ts
import { respond } from '@solobrand/http';

respond({ status: 'ok' });                                 // 200 {"data":{"status":"ok"}}
respond(null, 202, { message: 'Check your inbox.' });      // 202 {"data":null,"message":"…"}
respond(rows, 200, { meta: { page: 1, total: 42 } });      // 200 {"data":[…],"meta":{…}}
```

Its signature is `respond<T>(data: T, status = 200, extra: Omit<Envelope<T>, 'data'> = {}): Response`. The `Envelope` type is exported for your own typing:

```ts
import type { Envelope } from '@solobrand/http';

interface Envelope<T = unknown> {
  readonly data: T;
  readonly message?: string;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
  readonly meta?: Readonly<Record<string, unknown>>;
}
```

`message` is shown to people, so translate it first (`ctx.app.i18n.t('posts.published')`) rather than writing a sentence in code. Pages from `paginate()` already have the `{ data, meta }` shape (see [Queries](./database/queries#pagination)).

## Result and AppError

`@solobrand/core` gives you two ways to say that something failed, and both carry the same shape.

**`Result<T>`** is a value: `{ ok: true, value }` or `{ ok: false, error }`. Use it for expected failures that the caller should handle. Build one with `ok()` and `err()`:

```ts
import { AppError, err, ok, type Result } from '@solobrand/core';
import type { Database } from '@solobrand/db';

async function reserve(db: Database, tableId: number): Promise<Result<{ id: number }>> {
  const taken = await db.first('SELECT id FROM reservations WHERE table_id = ?', [tableId]);
  if (taken) return err(new AppError('conflict', 'reservations.table_taken'));
  const id = await db.table('reservations').insert({ table_id: tableId });
  return ok({ id });
}

const r = await reserve(db, 3);
if (!r.ok) throw r.error;   // rendered as 409 by the kernel
r.value.id;
```

**`AppError`** is an `Error` that implements `AppErrorShape`. Throw it from anywhere in a request (a FormRequest, middleware, a model) and the kernel renders it:

```ts
new AppError(code, messageKey = `errors.${code}`, { params?, errors? })
```

| Property | Meaning |
|---|---|
| `code` | a stable `ErrorCode` (see below). Clients may branch on it. |
| `status` | the HTTP status for the code, taken from `STATUS` |
| `messageKey` | a translation key, never a sentence |
| `params` | values interpolated into the message (`{param}`) |
| `errors` | field → message keys, for validation (see [Error messages](./validation#error-messages)) |

```ts
throw new AppError('not_found');                                   // key errors.not_found
throw new AppError('forbidden', 'posts.locked', { params: { title: post.title } });
throw new AppError('validation_failed', 'errors.validation_failed', {
  errors: { starts_at: ['reservations.in_the_past'] },
});
```

Add every key you raise to `lang/es.json` and `lang/en.json`. The core messages for every error code ship with `@solobrand/core` (`coreMessages`).

For developer-facing internal errors, `internalError(messageKey, params, message, errors?)` builds an `AppError('internal')` whose `message` is a readable English line for the logs, while `messageKey` stays the stable key.

## Error rendering

The kernel turns whatever is thrown during a request into a response:

- **An `AppError`** (or any object with a known `code` and a `messageKey`) becomes the envelope with `data: null`, its translated `message`, and, when present, its translated `errors`. The status is the code's.
- **Anything else** (a `TypeError`, a failed `fetch`) becomes `500` with the `errors.internal` message. The error and its stack are logged through `app.logger` as `http.unhandled` and never appear in the response. `AppError('internal')` is logged the same way.

Messages are translated with the request's locale, taken from `Accept-Language` among the supported ones (`es`, `en`), and otherwise the app's default. Validation entries are rendered with `{ attribute: field, ...params }`.

```http
POST /api/posts
Accept-Language: en

HTTP/1.1 422
{
  "data": null,
  "message": "The given data was invalid.",
  "errors": { "title": ["This field is required."] }
}
```

An error can bring its own response headers. A `RateLimitError` from the rate limiter carries `Retry-After` and `X-RateLimit-*`, and the kernel copies them onto the 429. Global middleware such as `secureHeaders()` also decorates error responses (404, 405 and 500 included), because errors from inner steps come back through `next()` already rendered.

If rendering itself fails (a broken translator, for example), the kernel answers a fixed `500` whose message is the bare key `errors.internal`.

## Error codes

`ErrorCode` is a closed set of stable names. A code is never renamed, so clients can rely on it. `STATUS` from `@solobrand/core` is the single map from code to HTTP status:

| Code | Status | Raised when |
|---|---|---|
| `validation_failed` | 422 | input fails its rules; a cast in a model refuses a value |
| `unauthenticated` | 401 | no valid session or token on a route that needs one |
| `forbidden` | 403 | `authorize()` didn't return `true`; a gate or scope denied |
| `not_found` | 404 | no route; `firstOrFail()` / `findOrFail()`; a gate denial with `{ hide: true }` |
| `conflict` | 409 | a `UNIQUE` or `FOREIGN KEY` constraint failed in D1 |
| `rate_limited` | 429 | a limiter or the login throttle refused the request |
| `csrf_mismatch` | 419 | a cookie-authenticated write without a valid CSRF token, or from a foreign origin |
| `payload_too_large` | 413 | the body exceeded `maxBody` or a `bodyLimit()` |
| `unsupported_media_type` | 415 | a body in a type the kernel does not read (`text/xml`, `text/plain`) |
| `invalid_state` | 409 | the operation doesn't fit the current state (for example, registering a provider after boot) |
| `unavailable` | 503 | a dependency is temporarily down |
| `internal` | 500 | a bug: a bad rule, an unbound token, invalid config, an unhandled exception |

`405 Method Not Allowed` (with an `Allow` header) isn't an error code. The router answers it directly when the path exists but the method doesn't.
