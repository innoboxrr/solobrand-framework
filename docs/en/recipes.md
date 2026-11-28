---
title: Recipes
outline: deep
---

# Recipes

Short, complete answers to things you will do in almost every app, written against the public API. Most of an app's CRUD comes from `app.json` (see [The generator and app.json](./generator)); these recipes cover what you write by hand. Each links to the page that explains its pieces in depth.

## A hand-written endpoint with its FormRequest

For an action that is not CRUD — sending an invoice, archiving something — write a `FormRequest` and point a route at it in `app/routes/api.ts`. `authorize()` is **false** by default: a request that forgets it is closed, not open. Mark hand-written requests and routes `// @a-mano` so `sb audit` knows they are yours.

```ts
// @a-mano
// app/http/requests/SendInvoiceRequest.ts
import { AppError } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { FormRequest, type HttpContext } from '@solobrand/http';
import type { RuleSet } from '@solobrand/validation';
import { Invoice } from '../../models/Invoice.js';

export class SendInvoiceRequest extends FormRequest<{ sent: true }> {
  override authorize(ctx: HttpContext): boolean {
    return ctx.user !== null;
  }

  override rules(): RuleSet {
    return { email: 'required|email' };
  }

  async handle(ctx: HttpContext, input: Readonly<Record<string, unknown>>) {
    const db = ctx.container.make(dbTokens.database);
    const invoice = await Invoice.query(db)
      .ownedBy('user_id', ctx.user!.id)
      .where('id', Number(ctx.params.id))
      .first();
    if (!invoice) throw new AppError('not_found');   // someone else's invoice does not exist
    // …send it to input.email…
    return { sent: true as const };
  }
}
```

```ts
// @a-mano
// app/routes/api.ts
import type { Router } from '@solobrand/http';
import { SendInvoiceRequest } from '../http/requests/SendInvoiceRequest.js';

export function apiRoutes(router: Router): void {
  router.group({ prefix: '/api', middleware: ['auth'], name: 'api.' }, (r) => {
    r.post('/invoices/:id(\\d+)/send', SendInvoiceRequest).name('invoices.send');
  });
}
```

`authorize()` runs first, then the body is parsed and validated; `handle` only sees fields that have rules, already validated and cast. It returns data (wrapped as `{ data }` with the request's `status`) or a `Response`. See [FormRequests and validation](./validation) and [Routing](./routing).

### Authorizing through a policy

To keep the rule in one place, register a policy and ask the gate. `ownerPolicy(column)` grants `show`, `view`, `update`, `destroy` and `delete` only when `row[column] === user.id`; everything else is denied. The gate picks the policy from the subject's `__subject`:

```ts
// app/providers/AuthServiceProvider.ts, in boot()
app.make(authTokens.gate).policy('Invoice', ownerPolicy('user_id'));
```

```ts
import { authorizeWith } from '@solobrand/auth';

const invoiceOf = async (ctx: HttpContext) => {
  const row = await Invoice.query(ctx.container.make(dbTokens.database)).where('id', Number(ctx.params.id)).first();
  return row === null ? null : { ...row, __subject: 'Invoice' };
};

override authorize(ctx: HttpContext): Promise<boolean> {
  return authorizeWith(null, 'update', invoiceOf, { hide: true })(ctx);
}
```

With `{ hide: true }`, a record that is not yours answers **404**, exactly like one that does not exist. On a plain handler, the same check is the `can('update', invoiceOf, { hide: true })` middleware. See [Authorization](./authorization).

### Testing it

The test that matters most in a multi-user app: someone else's record does not exist for you.

```ts
import { assertStatus } from '@solobrand/testing';
import { it } from 'vitest';
import { createUser, makeApp } from './support.js';

it('another user gets 404', async () => {
  const t = await makeApp();
  const alice = await createUser(t, 'alice@example.com');
  const bob = await createUser(t, 'bob@example.com');
  const { lastRowId } = await t.db.execute('insert into invoices (user_id, total) values (?, ?)', [alice.id, 1000]);

  const res = await t.actingAs(bob).request(`/api/invoices/${lastRowId}/send`, { json: { email: 'x@example.com' } });
  assertStatus(res, 404);
});
```

`sb generate` writes this test for every owned model. See [Testing](./testing).

## Responding with a business error

Throw an `AppError` with a stable code. The kernel turns it into the response, with the code's HTTP status and the translated message:

```ts
import { AppError } from '@solobrand/core';

if (reserva.estado === 'cancelada') {
  throw new AppError('conflict', 'reservas.already_cancelled');
}
```

```json
{ "reservas.already_cancelled": "The booking was already cancelled." }
```

Put the key in both `lang/en.json` and `lang/es.json`. The client receives `409` with `{ data: null, message }` and can branch on the code, never on the sentence. In a service that should not throw, return `err(new AppError(…))` from a `Result` instead. Codes and statuses: [Responses and errors](./responses).

## Your own service in the container

Create a typed token, bind it in `AppServiceProvider`, and resolve it wherever you need it:

```ts
// app/services/invoiceNumbers.ts
import { token } from '@solobrand/core';
import type { Database } from '@solobrand/db';

export class InvoiceNumbers {
  constructor(private readonly db: Database) {}
  async next(): Promise<string> {
    const row = await this.db.first<{ n: number }>('SELECT COUNT(*) AS n FROM invoices');
    return `F-${String((row?.n ?? 0) + 1).padStart(6, '0')}`;
  }
}

export const invoiceNumbers = token<InvoiceNumbers>('app.invoiceNumbers');
```

```ts
// app/providers/AppServiceProvider.ts
register(app: Application): void {
  app.singleton(invoiceNumbers, (c) => new InvoiceNumbers(c.make(dbTokens.database)));
}
```

```ts
// in a FormRequest
const numbers = ctx.container.make(invoiceNumbers);
```

`register()` only binds; use what other providers bound in `boot()`. See [Container and providers](./container).

### The validator, with a D1 lookup

The same mechanism configures framework services. The `unique:table,column` and `exists:table,column` rules count rows through a `lookup` function, and nothing binds a validator with one by default — without it they fail with a 500 (`validation.lookup_unavailable`), never by passing. The kernel validates with whatever is bound at `validationTokens.validator`, so bind a validator that supplies a D1 lookup, and register your custom rules on it:

```ts
// app/providers/AppServiceProvider.ts
import { dbTokens, type Primitive } from '@solobrand/db';
import { createValidator, validationTokens, type Validator } from '@solobrand/validation';

register(app: Application): void {
  app.singleton(validationTokens.validator, (c): Validator => {
    const inner = createValidator();
    inner.extend('slug', () => ({
      name: 'slug',
      validate: (value) =>
        typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? { ok: true } : { ok: false, messageKey: 'validation.slug' },
    }));
    const lookup = async (sql: string, params: readonly unknown[]): Promise<number> => {
      const row = await c.make(dbTokens.database).first(sql, params as readonly Primitive[]);
      return row === null ? 0 : Number(Object.values(row)[0]);
    };
    return {
      validate: (input, rules, ctx) => inner.validate(input, rules, { lookup, ...ctx }),
      extend: (name, factory) => inner.extend(name, factory),
    };
  });
}
```

Now `'email': 'required|email|unique:customers,email'` and `'handle': 'required|string|max:60|slug'` work in any FormRequest. Values are always bound parameters; table and column names are checked as identifiers. Add `validation.slug` to both `lang` files. See [FormRequests and validation](./validation).

## Reacting to a registration

Listen to the event in `boot()`, where everything is already registered:

```ts
// app/providers/AppServiceProvider.ts
boot(app: Application): void {
  app.events.on<{ userId: number }>('auth.registered', async ({ userId }) => {
    app.logger.info('user registered', { userId });
  });
}
```

Account events carry ids only, never e-mails or passwords. The others are `auth.login`, `auth.failed`, `auth.lockout`, `auth.verified`, `auth.password_reset` and `auth.password_changed` (all in `accountEvents` from `@solobrand/auth`). A listener that throws is reported and the rest still run. See [Events and the SoloBrand CRM](./events-crm).

## Searching only the user's records

Combine the owner filter with a search over several columns, without letting the `orWhere` escape the owner:

```ts
const term = `%${String(ctx.query.get('q') ?? '').slice(0, 100)}%`;
const page = await Reserva.query(db)
  .ownedBy('user_id', ctx.user!.id)
  .where((q) => q.where('cliente_nombre', 'like', term).orWhere('cliente_email', 'like', term))
  .paginate(Number(ctx.query.get('page') ?? 1));
```

`ownedBy()` is ANDed outside every other condition, and nothing lifts it — not `orWhere`, groups or `withTrashed()`. It applies to reads, counts, pages, updates and deletes alike, and a `null` owner is refused. Why it matters: [Known pitfalls](./pitfalls#orwhere-binds-to-the-condition-before-it) and [Queries](./database/queries).

## Several writes, all or nothing

On D1 the transaction is the batch: either every statement applies, or none does.

```ts
await db.batch([
  { sql: 'UPDATE accounts SET balance_cents = balance_cents - ? WHERE id = ?', params: [500, from] },
  { sql: 'UPDATE accounts SET balance_cents = balance_cents + ? WHERE id = ?', params: [500, to] },
]);
```

Amounts are always integer cents: see [Money](./database/money).

## Rate limiting a route

Declare a named limiter in the kernel and apply it to the route with `throttle(...)`. A route's limit runs the middleware named `throttle`, so register one over a store; `D1RateLimitStore` counts in the app's D1 with one atomic statement per hit:

```ts
// app/kernel.ts
import { D1RateLimitStore, throttle } from '@solobrand/http';

const store = new D1RateLimitStore(env['DB'] as D1Database);
const limit = throttle(store);
let table: Promise<void> | null = null;

middleware['throttle'] = async (ctx, next) => {
  table ??= store.ensureTable();   // CREATE TABLE IF NOT EXISTS, once per isolate
  await table;
  return limit(ctx, next);
};

return createKernel({
  app,
  routes,
  middleware,
  global,
  limiters: { exports: { max: 5, perSeconds: 60 } }, // by user id, else by IP
});
```

```ts
r.post('/reports/export', ExportReportRequest).throttle('exports');
```

Past the limit the response is `429 rate_limited` with `Retry-After` and `X-RateLimit-*` headers. A route with a limit but no `throttle` middleware is a configuration error at boot: every request gets a logged 500, nothing runs unthrottled. Pass `key: (ctx) => …` in a limit to count by something else. See [Security](./security).

## Opening the API to your frontend on another domain

By default the app is same-origin and there is no CORS at all. For a frontend on another origin, add it — whole, exactly — in `config/cors.ts`, or through the `CORS_ORIGINS` variable (comma-separated):

```ts
// config/cors.ts — exact origins only: no patterns, no '*'
origins: ['https://app.example.com'],
credentials: true,
maxAge: 600,
```

With an origin listed, the kernel mounts the `cors` middleware: it answers preflights, grants only listed origins and methods, and strips any CORS header a handler added for a foreign origin.

Cookie sessions also need the origin trusted by the CSRF check, which refuses other origins:

```ts
// bootstrap/app.ts
authProvider(undefined, { trustedOrigins: ['https://app.example.com'] }),
```

The session cookie is `__Host-` and `SameSite=Lax`, so a browser sends it only to requests from the same site (a sibling subdomain such as `app.example.com` → `api.example.com`). A frontend on an unrelated site cannot use the cookie session; give it an API token instead (next recipe). See [Security](./security).

## An API for another machine

For a script or an integration, issue an API token with only the scopes it needs, and protect the routes by scope. Declare the scopes in `config/auth.ts` (and `auth.api_tokens.scopes` in `app.json`):

```ts
tokens: { scopes: ['reservas:read', 'reservas:write'], defaultTtlDays: 90 },
```

A signed-in user creates the token from their session. The plain text comes back **once**; only its hash is stored:

```bash
curl -X POST https://my-app.example/auth/tokens \
  -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -b cookies.txt \
  -d '{"name":"Nightly export","scopes":["reservas:read"],"ttl_days":30}'
```

```json
{ "data": { "id": 7, "token": "sb_7_…", "scopes": ["reservas:read"], "expiresAt": "…" }, "message": "…" }
```

From code, `app.make(authTokens.tokens).issue(userId, 'Nightly export', ['reservas:read'])` returns a `Result<IssuedToken>`; an undeclared scope is refused and nothing is written. Then require the token and its scope:

```ts
router.group({ prefix: '/api', middleware: ['auth:token', 'scope:reservas:read'] }, (r) => {
  r.get('/reservas', IndexReservaRequest);
});
```

The client sends `Authorization: Bearer sb_7_…`. A bearer request is judged by the token only and needs no CSRF token; revocation and expiry apply on the next request. See [API tokens and scopes](./auth/tokens).
