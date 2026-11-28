---
title: Email verification
---

# Email verification

SoloBrand can confirm that a user controls the e-mail address they registered with. Verification links are random, single use, expiring, and stored only as hashes. Whether your app *requires* a verified address is one switch.

## Flow

1. A user registers. The account service creates a verification link and mails it.
2. The link points to the frontend page `<appUrl>/auth/verify-email?token=<token>`.
3. That page posts the token to `POST /auth/email/verify`.
4. The user's `email_verified_at` is set and `auth.verified` is emitted with `{ userId }`.

The `/auth/verify-email` page is served by the SPA, not the Worker: the template's `wrangler.jsonc` excludes it from `run_worker_first`. The React kit ships `VerifyEmailPage` for it (see [Frontend](../frontend)).

## Sending the link

The link is sent automatically on registration. A signed-in user can ask for another one:

```http
POST /auth/email/resend
X-CSRF-Token: …
```

It answers `202` at once and sends the mail in `waitUntil`, so response time says nothing. Nothing is sent if the address is already verified, and sending is throttled per user. A new link spends the older ones.

```ts
await ctx.container.make(authTokens.accounts).sendVerification(user.id);
```

Links expire after `verification.ttlMinutes` (default 1440, one day). Mail goes through the `Mailer` port; see [SoloBrand services](../services).

## Verifying

```http
POST /auth/email/verify
Content-Type: application/json

{ "token": "…" }
```

Success answers `200` with `{ data: { user }, message }`. An unknown, expired or already-used token answers `422` with `errors.token: ['auth.token_invalid']`.

- Only the request that atomically flips `used_at` wins: a token cannot be used twice, even concurrently.
- If someone **is** signed in, the token must be theirs: a signed-in user cannot spend, or even burn, another user's link.

## Requiring verified users

Turn it on in `app.json`:

```json
{ "auth": { "verify_email": true } }
```

which maps to `verification.required: true` in `config/auth.ts`. Then:

- the [API token](./tokens) routes require a verified session;
- you protect your own routes with the `verified` middleware, which answers `403` with `auth.email_not_verified` until the address is verified.

```ts
router.group({ prefix: '/api', middleware: ['auth', 'verified'] }, (r) => {
  r.post('/posts', StorePostRequest);
});
```

Login itself still works for an unverified user; `verified` is what stops them. In tests, `actingAs(user)` treats the user as verified unless you pass `email_verified_at: null` (see [Testing](../testing)).
