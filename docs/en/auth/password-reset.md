---
title: Password reset
---

# Password reset

Users who forget their password get a single-use link by e-mail. The flow never reveals whether an address has an account, and a successful reset logs the account out everywhere.

## Flow

1. The user submits their e-mail to `POST /auth/forgot-password`.
2. If the address has an account, a reset link is mailed: `<appUrl>/auth/reset-password?token=<token>`.
3. The frontend page at that URL posts the token and the new password to `POST /auth/password/reset`.
4. The password is replaced, and every session and API token of the user is closed.

`/auth/reset-password` is a frontend page served by the SPA (the template excludes it from `run_worker_first`); the API that page calls lives on another path, `/auth/password/reset`, so the POST reaches the Worker. The React kit ships `ForgotPasswordPage` and `ResetPasswordPage`.

::: tip Before 0.1.21
The API was `POST /auth/reset-password`, the same path as the page: once deployed the POST went to the static assets and answered `405`, so no reset ever finished on Cloudflare. From 0.1.21 the route is `POST /auth/password/reset` (same name, `auth.reset-password`, same body) and `@solobrand/react` calls it. An app that already mounted `POST /auth/password/reset` itself as a workaround keeps its own route (the framework skips its one); you can delete yours after upgrading.
:::

## Requesting a reset

```http
POST /auth/forgot-password
Content-Type: application/json

{ "email": "ana@example.com" }
```

It always answers `202` with `{ data: null, message }` (`auth.forgot.sent`): same status, same bytes for a known and an unknown address. The work runs in `waitUntil`, so timing says nothing either. Requests are throttled per address, and a new link spends the older ones.

```ts
await ctx.container.make(authTokens.accounts).requestPasswordReset(email);
```

If `APP_URL` is local (`http://localhost:8787`, the template's fallback) and the request is not, it
answers `503` with `auth.app_url_missing` instead, for every address, and mails nothing: a deployed
app whose `APP_URL` never arrived would otherwise mail links that do not open. Links are always built
on `APP_URL`, never on the request's host (a forged `Host` must not pick where a token goes).

## Issuing a link without mailing it

```ts
const r = await accounts.issuePasswordResetLink!(userId, { origin: ctx.request.url });
// r.value: { link, expires_at } — or not_found / unavailable `auth.app_url_missing`
```

The same link, table, TTL and effect as the mailed one (older links spent; on use every session
closes and every API token is revoked), returned to a trusted server-side caller that delivers it
itself: [owner-access `owners.access_link`](../owner-access#owners-access-link). It mails nothing
and emits `auth.password_reset_link` with `{ userId }`. The caller authorizes and audits; never log
the link.

## Resetting

```http
POST /auth/password/reset
Content-Type: application/json

{ "token": "…", "password": "…", "password_confirmation": "…" }
```

The new password goes through the same [policy](./registration#passwords). Success answers `200`. A bad, expired or used token answers `422` with `errors.token: ['auth.token_invalid']`.

In one D1 batch the reset:

- sets the new hash;
- spends every reset link of the user;
- deletes every session;
- revokes every API token.

It then lifts the account-wide login lockout, emits `auth.password_reset` with `{ userId }`, and mails a "password changed" notice.

```ts
const result = await accounts.resetPassword(token, newPassword); // Result<User>
```

## Security notes

- Links are 32 random bytes; only their SHA-256 is stored in `password_resets`.
- Links are **single use**: an atomic compare-and-set on `used_at` means only one request can consume a token, even concurrently.
- Links expire after `reset.ttlMinutes` (default 60, at most 24 hours).
- A link issued before a password change is dead after it.
- The reset token travels in the page URL; keep that page free of third-party scripts.

::: warning Deploy caveat
`sb build` deploys the `run_worker_first` list of `wrangler.jsonc`, with the exclusions for `/auth/reset-password` and `/auth/verify-email` (it refuses a list without them). See [Known pitfalls](../pitfalls).
:::
