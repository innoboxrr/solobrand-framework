# @solobrand/auth — Gate & policies

```ts
import { createGate, ownerPolicy, guest, can, authorizeWith } from '@solobrand/auth';

const gate = createGate({ scopes: { 'Post.update': 'posts:write' } });
gate.policy('Post', ownerPolicy('user_id', { extra: { index: () => true } }));
gate.define('feed', guest(() => true));          // the only way a null user passes
gate.before((u) => (admins.has(u.id) ? true : undefined)); // opt-in override

router.put('/posts/:id', handler, [auth, can('update', loadPost, { hide: true })]);

class UpdatePost extends FormRequest {
  authorize(ctx: HttpContext) { return authorizeWith(null, 'update', loadPost, { hide: true })(ctx); }
}
```

## Rules (each has a test in `gate.test.ts`)

1. **Deny by default.** An ability no `define()` / policy lists is denied. A subject
   whose `__subject` has no registered policy is denied (never falls back to `define`).
   Inherited keys (`toString`, `constructor`) are never abilities. Only a literal `true` allows.
2. **Guests are denied** before any check runs, unless the check is wrapped in `guest()`.
3. **Scopes before everything.** An ability may require a scope (`scopes` option or
   `requireScope(ability, scope, subject?)`). A token principal without it is denied even
   if the policy or a `before` hook would allow. Sessions carry `'*'`.
   **A token on an ability that declares no scope is denied** (AUD-28) unless it holds `*` or the
   check itself reads its `scopes` (`hasScope(user, 'x')`); a `before` hook cannot admit it.
4. **`before` hooks** are opt-in, run for signed-in users after the scope check:
   `true` allows, `false` denies, `undefined` defers. They cannot invent an ability
   nobody defined.
5. **A check that throws is denied** and reported (`report` option, default `console.error`);
   a reporter that throws still leaves it denied.
6. **`authorize`** throws `forbidden` (or `unauthenticated` for a null user); with
   `{ hide: true }` always `not_found`, identical for every cause, so existence never leaks.
7. **`ownerPolicy(column)`**: `show/view/update/destroy/delete` only when
   `row[column] === user.id` (number, or a strictly numeric string; missing/null/odd never matches).

## Status

- **Implemented:** `PolicyGate`/`createGate` (contract `Gate` + `before`, `requireScope`, `denies`),
  `guest()`, `ownerPolicy`/`isOwner`, `can()` middleware, `authorizeWith()` FormRequest helper;
  exported from `@solobrand/auth`.
- **Tested:** 45 tests — deny-by-default, guests, before hooks, throwing/async policies,
  hidden 404s, the scope × policy matrix, owner policy edge cases, middleware and helper.
- **Wired:** `defaultAuthParts.gate` builds a `createGate()` singleton bound to
  `authTokens.gate` (provider sub-front, 4df430e); checks that throw are reported to
  `app.logger.error('auth.gate_check_failed')`. Register policies in a provider's `boot()`;
  `before`/`requireScope` via `app.make(authTokens.gate) as PolicyGate` or a custom `gate` part.
- **Left:** nothing in this sub-front.
