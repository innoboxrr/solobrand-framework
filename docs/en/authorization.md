---
title: Authorization (gates and policies)
outline: deep
---

# Authorization (gates and policies)

Authentication tells you **who** is making a request; authorization decides **what** they may do. SoloBrand follows Laravel's gates and policies, with one difference that matters: everything is **closed by default**. An ability nobody granted is denied, a guest is denied, a check that throws is denied, and a FormRequest that forgets `authorize()` is denied.

## Gates

The auth provider binds one gate per app at `authTokens.gate`. Define a plain ability with `define()`:

```ts
import { authTokens } from '@solobrand/auth';

// app/providers/AuthServiceProvider.ts
boot(app: Application): void {
  const gate = app.make(authTokens.gate);
  gate.define('reports.view', (user) => user.emailVerifiedAt !== null);
}
```

Then ask it:

```ts
await gate.allows(ctx.user, 'reports.view');      // → boolean
await gate.authorize(ctx.user, 'reports.view');   // throws when denied
```

`authorize()` throws `AppError('forbidden')` (403), or `AppError('unauthenticated')` (401) for a guest. With `{ hide: true }` it always throws `not_found` (404), identical for every cause, so the caller cannot tell "it exists but isn't yours" from "it doesn't exist":

```ts
await gate.authorize(ctx.user, 'update', post, { hide: true });
```

A check returns `boolean` or `Promise<boolean>`; only a literal `true` allows.

### Guests

A `null` user is denied **before** any check runs. To let guests through, wrap the check in `guest()`; it is the only way a guest passes:

```ts
import { guest } from '@solobrand/auth';

gate.define('posts.feed', guest(() => true));
```

### `before` hooks

The concrete gate (`PolicyGate`, what `createGate()` returns) adds opt-in `before` hooks, for example an admin override. They run for signed-in users after the scope check: `true` allows, `false` denies, `undefined` or `null` defers to the policy. They cannot invent an ability nobody defined.

```ts
import type { PolicyGate } from '@solobrand/auth';

const gate = app.make(authTokens.gate) as PolicyGate;
const off = gate.before((user) => (admins.has(user.id) ? true : undefined));
```

`before()` returns a function that removes the hook.

## Policies

A policy is a map from ability to check for one **subject name**:

```ts
import type { Policy } from '@solobrand/auth';

type PostRow = { user_id: number; published: boolean };

export const PostPolicy: Policy<PostRow> = {
  index: () => true,
  show: (user, post) => post.published || post.user_id === user.id,
  update: (user, post) => post.user_id === user.id,
  destroy: (user, post) => post.user_id === user.id,
};

gate.policy('Post', PostPolicy);
```

The gate finds the policy through the subject's `__subject` property:

```ts
await gate.allows(ctx.user, 'update', { ...row, __subject: 'Post' });
await gate.allows(ctx.user, 'store', { __subject: 'Post' }); // class-level ability
```

Register policies in a provider's `boot()`. Generated apps do it in `app/policies/index.ts` (`registerPolicies(gate)`), called from `AuthServiceProvider`, with one `gate.policy('<Model>', <Model>Policy)` per model.

### Owner policies

The common case, "only the owner may see, change or delete it", is built in:

```ts
import { ownerPolicy } from '@solobrand/auth';

gate.policy('Post', ownerPolicy('user_id', { extra: { index: () => true, store: () => true } }));
```

`ownerPolicy(column)` grants `show`, `view`, `update`, `destroy` and `delete` only when `row[column] === user.id` (a number, or a strictly numeric string; a missing, `null` or odd value never matches). Pass `abilities` to change the list and `extra` to merge other checks. `isOwner(user, row, column)` is the same test on its own.

Pair it with `{ hide: true }` so others get 404. The generator does exactly this from `app.json`:

```json
"policy": { "owner": "user_id", "public": ["index", "show"] }
```

## Closed by default

The rules, each with a test in `@solobrand/auth`:

1. An ability no `define()` or policy lists is **denied**. A subject whose `__subject` has no registered policy is denied; it never falls back to `define()`. Inherited keys such as `toString` are never abilities.
2. **Guests are denied** unless the check is wrapped in `guest()`.
3. **Scopes come first.** An ability may require a token scope; a token principal without it is denied even if the policy or a `before` hook would allow. Sessions carry `'*'`.
4. `before` hooks are opt-in.
5. **A check that throws is denied** and reported (the provider reports to `app.logger.error('auth.gate_check_failed')` with ids only).
6. Only a literal `true` allows.

Require scopes per ability when you create a gate, or later:

```ts
import { createGate } from '@solobrand/auth';

const gate = createGate({ scopes: { 'Post.update': 'posts:write', 'reports.view': 'reports:read' } });
gate.requireScope('destroy', 'posts:write', 'Post'); // subject optional
```

Keys are `'ability'` or `'Subject.ability'`. To use options on the app's gate, give the provider your own `gate` part or call `requireScope` on `app.make(authTokens.gate) as PolicyGate`.

## Using in FormRequests

`FormRequest.authorize()` returns `false` by default, so a request that forgets it is closed. It must return exactly `true`; anything else is a 403. It runs **before** validation, so an unauthorized caller cannot even probe your `unique` rules.

`authorizeWith()` turns a gate check into a one-line `authorize()`:

```ts
import { authorizeWith } from '@solobrand/auth';

const postOf = async (ctx: HttpContext) => {
  const db = ctx.container.make(dbTokens.database);
  const row = await Post.query(db).where('id', Number(ctx.params.id)).first();
  return row ? { ...row, __subject: 'Post' } : null;
};

class UpdatePostRequest extends FormRequest {
  override authorize(ctx: HttpContext) {
    return authorizeWith(null, 'update', postOf, { hide: true })(ctx);
  }
  // rules(), handle() …
}
```

Pass `null` as the gate to use the container's. The subject is a value or a function of the request; a resolver that returns `null`/`undefined` means "does not exist" (404 with `hide`, else `false`). Without `hide` a denial returns `false` and the kernel answers 403; with `hide` it throws `not_found`.

Generated FormRequests call helpers in `app/http/support.ts` (`allows(ctx, 'store', Post)` for class-level actions, the row loaded and checked with `hide` for `show`, `update`, `destroy`).

## Using in routes

`can(ability, subject?, options?)` is the same check as route middleware. Routes take middleware **by name**, so register it in the kernel first:

```ts
import { can } from '@solobrand/auth';

createKernel({
  app,
  middleware: { 'can:update-post': can('update', postOf, { hide: true }) },
  routes: (r) => {
    r.group({ prefix: '/api', middleware: ['auth'] }, (api) => {
      api.patch('/posts/:id(\\d+)', UpdatePostRequest).middleware('can:update-post');
    });
  },
});
```

It throws `forbidden` (401 for a guest), or `not_found` with `hide` or when the subject resolves to nothing. Pass `{ gate }` to use a gate other than the container's.
