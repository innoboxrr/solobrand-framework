---
title: API tokens and scopes
outline: deep
---

# API tokens and scopes

Scripts, integrations and other servers authenticate with personal API tokens, sent as `Authorization: Bearer <token>`. A token belongs to a user, carries a list of **scopes** that limit what it can do, and expires. Like every other secret in SoloBrand, it is shown once and only its hash is stored.

Enable tokens in `app.json` by declaring the scopes your app understands:

```json
{
  "auth": {
    "api_tokens": { "scopes": ["posts:read", "posts:write"] }
  }
}
```

Declare the same scopes in `app.json` (`auth.api_tokens.scopes`) and in `config/auth.ts` (`tokens.scopes`): keeping the two in sync is not automated yet, so change both. Scopes in the template's config must look like `resource:verb`.

## Issuing tokens

A signed-in person issues a token from their browser session:

```http
POST /auth/tokens
X-CSRF-Token: …
Content-Type: application/json

{ "name": "Deploy script", "scopes": ["posts:read"], "ttl_days": 30 }
```

```json
{
  "data": { "id": 7, "token": "sb_7_Jb3…", "scopes": ["posts:read"], "expiresAt": "2027-01-10T12:00:00.000Z" },
  "message": "…"
}
```

The answer is `201` with `Cache-Control: no-store`. **`token` is never shown again**: store it now.

- `name`: required, 1–100 characters.
- `scopes`: required, a list; every scope must be declared in config, or nothing is issued.
- `ttl_days`: optional integer 1–3650; omitted = `tokens.defaultTtlDays` (90); `null` in config means no expiry, which is discouraged.

The token routes require a **session** (`auth:session`, plus `verified` when verification is required). A token can never mint, list or revoke tokens.

From code, use the `TokenManager`:

```ts
import { authTokens } from '@solobrand/auth';

const tokens = ctx.container.make(authTokens.tokens);
const issued = await tokens.issue(user.id, 'CLI', ['posts:read'], 30);
if (!issued.ok) return issued;          // e.g. an undeclared scope
issued.value.plainText;                 // sb_<id>_<secret>, shown once

await tokens.list(user.id);             // [{ id, name, scopes, lastUsedAt, expiresAt }]
```

### What a token is

A token is `<prefix><id>_<secret>`: the configured prefix (`sb_`), the row id, and 32 random bytes in base64url. Only `SHA-256(secret)` is stored in `api_tokens.token_hash`. When a request arrives the guard looks the row up by id and compares hashes in constant time; an unknown id, a wrong secret and a malformed token all do the same crypto work, so timing tells an attacker nothing.

On every request the guard also checks that the token is not revoked, not expired (at the exact instant; an unreadable expiry fails closed), and that its user still exists. `last_used_at` is written at most once a minute.

The token is read **only** from the `Authorization: Bearer` header. `?token=`, `?access_token=` and cookies are ignored.

## Scopes

A token carries only the scopes it was issued with, and only those **still declared** in config: remove a scope from `config/auth.ts` (including `*`) and every token carrying it loses it at once. Editing the `scopes` column in the database cannot escalate a token, because the guard re-filters it against the config on every request.

`*` is a valid scope only if you declare it. A session principal always carries `'*'`, so scope checks never stop a signed-in browser.

To check a scope yourself:

```ts
import { principalHasScope } from '@solobrand/auth';

if (!principalHasScope(ctx.user!, 'posts:write')) { /* … */ }
```

## Protecting routes by scope

Use `auth:token` (tokens only) or `auth` (session or token), then `scope:<name>`:

```ts
router.group({ prefix: '/api', middleware: ['auth'] }, (r) => {
  r.get('/posts', IndexPostRequest).middleware('scope:posts:read');
  r.post('/posts', StorePostRequest).middleware('scope:posts:write');
});
```

A principal without the scope gets `403` with `auth.tokens.missing_scope`. The `scope:<name>` middleware works for any name; the factory builds one per name.

Scopes can also be tied to abilities in the [gate](../authorization#closed-by-default), so a token lacking the scope is denied whatever the policy says. Generated apps do this from `app.json`:

```json
"policy": { "owner": "user_id", "scopes": { "index": "posts:read", "store": "posts:write" } }
```

On row actions (`show`, `update`, `destroy`) the generated code asks the gate with `hide`, so a token missing the scope gets `404`, not `403`.

## Revoking

```http
DELETE /auth/tokens/7
```

Only the owner can revoke a token. Someone else's token id and a missing one both answer `404`. Revocation takes effect on the very next request.

```ts
await tokens.revoke(user.id, 7); // → true when it was the user's live token
```

A [password reset](./password-reset) revokes every token of the user. Old revoked and expired rows stay in `api_tokens`; pruning them is not scheduled yet.
