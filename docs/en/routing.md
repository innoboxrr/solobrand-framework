---
title: Routing
outline: deep
---

# Routing

Routes map a method and a path to an **action**: a `FormRequest` class, or a small handler
function. You write your own routes in `app/routes/api.ts`, much like Laravel's
`routes/api.php`; the routes `app.json` generates live in `app/routes/<model>.ts`.

## Basic routes

The router has a method per HTTP verb. Each takes a path and an action:

```ts
// app/routes/api.ts
import { respond, type Router } from '@solobrand/http';
import { StorePostRequest } from '../http/requests/post/StorePostRequest.js';

export function apiRoutes(router: Router): void {
  router.get('/api/health', () => respond({ status: 'ok' }));
  router.post('/api/posts', StorePostRequest);
  router.put('/api/posts/:id', UpdatePostRequest);
  router.patch('/api/posts/:id', UpdatePostRequest);
  router.delete('/api/posts/:id', DestroyPostRequest);
}
```

Prefer a `FormRequest` for anything that reads input or needs authorization: it validates,
authorizes and handles in one place, and its `authorize()` is closed by default (see
[FormRequests and validation](./validation)). A handler is a plain function of the
`HttpContext` that returns a `Response`:

```ts
import type { HttpContext } from '@solobrand/http';

router.get('/api/time', (ctx: HttpContext) => Response.json({ data: ctx.app.clock.now() }));
```

The router answers the rest for you: `HEAD` runs the matching `GET` without a body, `OPTIONS`
answers 204 with `Allow`, a known path with another method is a 405 with `Allow`, and an unknown
path is a 404. A trailing slash is ignored. Registering the same method and path twice is a
configuration error at boot.

### Resource routes

`resource(name, actions)` registers the five conventional routes at once, for the actions you
pass:

```ts
router.resource('posts', {
  index: IndexPostRequest,
  show: ShowPostRequest,
  store: StorePostRequest,
  update: UpdatePostRequest,
  destroy: DestroyPostRequest,
});
```

| Method | Path | Action | Name |
|---|---|---|---|
| `GET` | `/posts` | `index` | `posts.index` |
| `POST` | `/posts` | `store` | `posts.store` |
| `GET` | `/posts/:id` | `show` | `posts.show` |
| `PUT`, `PATCH` | `/posts/:id` | `update` | `posts.update` |
| `DELETE` | `/posts/:id` | `destroy` | `posts.destroy` |

### Named routes and URLs

Give a route a name with `.name()` and build its URL with `router.url()`:

```ts
router.get('/api/posts/:id/pdf', PostPdfRequest).name('posts.pdf');

router.url('posts.pdf', { id: 7 });              // '/api/posts/7/pdf'
router.url('posts.pdf', { id: 7, download: 1 }); // '/api/posts/7/pdf?download=1'
```

Params the path does not use become the query string. `url()` checks each param against the
route's constraint, and an unknown name throws `errors.route_unknown`. Inside a request, the
router is `ctx.container.make(httpTokens.router)`.

## Parameters

A `:name` segment captures one path segment. Its value is URI-decoded and available in
`ctx.params`:

```ts
router.get('/api/posts/:id', ShowPostRequest);

// inside the action
const id = Number(ctx.params.id);
```

Add a regular expression in parentheses to constrain it. The constraint is anchored to the
whole segment, so `:id(\d+)` never matches `12abc`:

```ts
router.get('/api/posts/:id(\\d+)', ShowPostRequest);
router.get('/api/posts/drafts', DraftsRequest);
```

When two routes could match, the more specific one wins whatever the registration order:
static segments beat constrained parameters, which beat plain ones. Above, `/api/posts/drafts`
always reaches `DraftsRequest`.

::: tip Treat parameters as untrusted input
A parameter is decoded before you see it: `GET /files/..%2F..%2Fsecret` hands your action
`../../secret`. Validate parameters like any other input, and never build a file key or a path
from one without checking it. See [Known pitfalls](./pitfalls).
:::

The query string is `ctx.query`, a `URLSearchParams`. A FormRequest's rules see the query and
the body together.

## Groups and prefixes

`group(options, routes)` shares a path prefix, middleware and a name prefix among routes. Groups
nest, and each level stacks on the one outside it:

```ts
router.group({ prefix: '/api', middleware: ['auth'], name: 'api.' }, (api) => {
  api.resource('posts', { index: IndexPostRequest, store: StorePostRequest }); // api.posts.index, …

  api.group({ prefix: '/admin', middleware: ['verified'], name: 'admin.' }, (admin) => {
    admin.get('/stats', StatsRequest).name('stats');                          // GET /api/admin/stats, api.admin.stats
  });
});
```

The generated routes use exactly this shape: every non-public action of a model sits in a
`/api` group behind `auth`, and public actions get a group of their own.

```ts
// app/routes/booking.ts (generated)
export function bookingRoutes(router: Router): void {
  router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
    r.resource('bookings', { index: IndexBookingRequest, show: ShowBookingRequest, store: StoreBookingRequest, update: UpdateBookingRequest, destroy: DestroyBookingRequest });
  });
}
```

## Middleware

A middleware is a function of the context and the next step. It may return early, or call
`next()` — at most once — and change the response on the way out:

```ts
import type { Middleware } from '@solobrand/http';

export const jsonOnly: Middleware = async (ctx, next) => {
  const type = ctx.request.headers.get('content-type') ?? '';
  if (ctx.method === 'POST' && !type.toLowerCase().startsWith('application/json')) {
    return Response.json({ data: null, message: ctx.app.i18n.t('app.errors.json_only') }, { status: 415 });
  }
  return next();
};
```

Attach middleware to a route by **name** with `.middleware()`, or to a whole group with the
group's `middleware` option:

```ts
router.post('/api/posts', StorePostRequest).middleware('auth', 'json-only');
```

Middleware runs global first (around routing), then group, then route, then the action. An
error thrown by any inner step comes back from `next()` already rendered as a response, so an
outer middleware still decorates it.

### Rate limiting a route

`.throttle(limiter)` applies a named limiter to a route:

```ts
router.post('/api/contact', ContactRequest).throttle('contact');
```

Limiters are declared in the kernel, and the kernel needs a middleware named `throttle` that
counts them — `throttle(store)` over a rate-limit store:

```ts
import { createKernel, throttle, D1RateLimitStore } from '@solobrand/http';

createKernel({
  app,
  routes,
  middleware: { throttle: throttle(new D1RateLimitStore(env.DB)) },
  limiters: { contact: { max: 5, perSeconds: 60 } },
});
```

A request is counted by user id when signed in, else by IP. Past the limit the answer is 429
with `Retry-After`. A route that names a limiter with no `throttle` middleware is a boot error,
never an unthrottled route. See [Security](./security).

## Named middleware

Named middleware is declared once, in `app/kernel.ts` — Laravel's middleware aliases. Your own
go in `app/http/middleware/index.ts`:

```ts
export const appMiddleware: Readonly<Record<string, Middleware>> = {
  'json-only': jsonOnly,
};
```

and the kernel receives them with the framework's:

```ts
createKernel({
  app,
  routes,
  middleware: { 'secure-headers': secureHeaders(), ...appMiddleware },
  global: ['secure-headers'],   // run on every request, in this order, around routing
});
```

`createKernel` also takes `limiters` and `maxBody` (the body size limit in bytes, 1 MiB by
default).

### Middleware the framework registers

The auth provider contributes these names through the kernel registry, so you can use them
without wiring anything:

| Name | What it does |
|---|---|
| `auth` | A session or an API token; 401 otherwise |
| `auth:session` | Only a session cookie (a `Bearer` request is refused) |
| `auth:token` | Only an API token |
| `verified` | 403 until the user's e-mail is verified |
| `guest` | Only when nobody is signed in |
| `scope:<name>` | The token must carry the scope `<name>`, e.g. `scope:posts:read` |
| `auth.cookies`, `auth.csrf` | Global: writes the session cookie; checks the CSRF token |

`auth.cookies` and `auth.csrf` are added to the global list after the app's own. To place them
yourself, list them in `global`. See [Authentication](./auth/) and [Security](./security).

### The kernel registry

A provider can contribute routes, middleware, middleware factories, globals and limiters
without the app wiring them, through `kernelRegistry(app)`, from `register()` or `boot()` (the auth
provider does it in `register()`):

```ts
import { kernelRegistry } from '@solobrand/http';

register(app: Application): void {
  const k = kernelRegistry(app);
  k.routes((r) => r.get('/api/billing/status', BillingStatus));
  k.middleware('billing', billingMiddleware);
  k.middlewareFactory('plan', (plan) => requirePlan(plan));   // 'plan:pro'
  k.global('billing');
  k.limiter('billing', { max: 10, perSeconds: 60 });
}
```

Provider routes run after the app's. A global the app also lists takes the app's position. A
name owned twice — by the registry and by `createKernel`'s options — is refused, never
overridden, and the registry is sealed once the kernel has read it.
