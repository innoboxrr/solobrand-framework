---
title: Registration and login
outline: deep
---

# Registration and login

The account endpoints are built so that nobody can learn whether an e-mail address has an account, and so that guessing passwords is slow and capped. Every flow answers the same whether or not the address exists, and every one is throttled.

## Registration

```http
POST /auth/register
Content-Type: application/json

{ "name": "Ana", "email": "ana@example.com", "password": "correct horse battery staple" }
```

| Field | Rules |
|---|---|
| `name` | `nullable|string|max:255` |
| `email` | `required|string|email|max:255`, trimmed and lowercased |
| `password` | `required|string|max:1024`, plus the [password policy](#passwords) |

The answer is always `202` with `{ data: null, message }` (`auth.register.check_email`), **including when the address is already taken**: the owner of that address receives an "account already exists" e-mail instead, and the response bytes are identical. A new account gets a [verification link](./verification) right away.

Invalid input (a malformed e-mail, a password that fails the policy) answers `422` with the field errors; those checks don't depend on whether the address exists.

The route is behind `guest`: a signed-in user gets `403`.

::: info
`register` hashes the password in both branches, but a new account does two more writes than a taken one: the answer is identical and the timing close, not equal. With `verification.required` off, someone who just registered an address can learn whether it already existed by trying to log in with their own password.
:::

### `app.json` registration modes

`app.json` accepts `auth.registration: "open" | "invite" | "closed"`. The template's `config/auth.ts` passes it to the auth config (`registration`), and `POST /auth/register` honours it:

| `auth.registration` | `POST /auth/register` |
|---|---|
| `"open"` (or absent) | anyone can sign up, as described above |
| `"closed"` | `403` with `auth.registration_closed`; nothing is hashed, written or mailed |
| `"invite"` | the same as `"closed"` for now: invitations are not built yet |

Login, password reset and verification work the same in every mode, and accounts created in code (`accounts.register(...)`, a seeder, an admin route of your own) are not affected: that is how a closed app adds its users.

::: warning Apps created before 0.1.1
Their `config/auth.ts` does not forward `registration`, so `/auth/register` stays open. Add `registration?: 'open' | 'invite' | 'closed'` to `AuthSpec`, `registration: z.enum(['open', 'invite', 'closed'])` to the schema and `registration: declared.registration ?? 'open'` to the defaults, as the template does now.
:::

### Listening for new users

The account service emits `auth.registered` with `{ userId }`:

```ts
// app/providers/AppServiceProvider.ts
boot(app: Application): void {
  app.events.on<{ userId: number }>('auth.registered', async ({ userId }) => {
    // send a welcome, create defaults…
  });
}
```

See [Events and the SoloBrand CRM](../events-crm).

## Login

```http
POST /auth/login
Content-Type: application/json

{ "email": "ana@example.com", "password": "correct horse battery staple" }
```

Success answers `200` with `{ data: { user }, message }`, sets the [session cookie](./sessions) and returns the session's CSRF token in the `X-CSRF-Token` response header.

An unknown e-mail and a wrong password get the **same** `422` body (`errors.email: ['auth.failed']`), and both do exactly one password hash verification (a dummy hash for unknown e-mails), so neither the body nor the timing reveals the account. A stored hash weaker than the current config is re-hashed transparently on a successful login.

```ts
// what the route does, through the AccountService port
const accounts = ctx.container.make(authTokens.accounts);
const result = await accounts.attempt(email, password, ctx.ip);
if (result.ok) await ctx.container.make(authTokens.sessions).login(ctx, result.value);
```

`ctx.ip` is the client address as Cloudflare saw it (`CF-Connecting-IP`), never `X-Forwarded-For`.

### Changing the password

A signed-in browser session changes its password with:

```http
POST /auth/password
X-CSRF-Token: …
Content-Type: application/json

{ "current_password": "…", "password": "…", "password_confirmation": "…" }
```

The current password is checked (and throttled), every session of the user is closed, outstanding reset links are spent, the current browser gets a fresh rotated session, and the owner receives a "password changed" e-mail.

## Throttling

Every login attempt is counted **before** the password is verified, atomically, so concurrent guesses cannot all read "0 attempts" and slip past the limit. Three counters apply per `throttle.decaySeconds` window (15 minutes by default):

| Counter | Budget |
|---|---|
| e-mail + client IP | `throttle.maxAttempts` (5) |
| client IP alone (one address spraying many e-mails) | 10 × `maxAttempts` |
| account alone (one e-mail from many addresses) | 10 × `maxAttempts` |

IPv6 addresses are bucketed by /64. Unknown e-mails are counted exactly like real ones. Counters live in `auth_attempts` under SHA-256 keys, so no e-mail or IP is stored. Over the budget, the answer is `429` with `Retry-After`, and the service emits `auth.lockout`.

A successful login clears its e-mail + IP and account counters and gives back the IP budget it used; a [password reset](./password-reset) lifts the account lockout.

```ts
authProvider({ throttle: { maxAttempts: 3, decaySeconds: 600 } });
```

::: warning Known issue (SEC-011)
The account-wide counter is checked for every source before the password, so an attacker spreading failed attempts over enough addresses can keep the real owner locked out for the whole window, even with the right password. Resetting the password clears it. A fix is tracked in `security/FINDINGS.md`.
:::

## Passwords

Passwords are hashed with **PBKDF2-HMAC-SHA256** (WebCrypto), 16-byte salt, 32-byte key, stored as `pbkdf2_sha256$<iterations>$<salt>$<hash>`. The default and maximum is 100 000 iterations: that is the cap Cloudflare Workers allows, and the hasher refuses a higher setting at boot. Verification is constant-time.

Each app sets its own policy in `config/auth.ts` → `passwords`, and every path that sets a password uses it: register, the owner's setup and invitation links (they are reset links), reset and change. A new password is refused, with translation keys:

- fewer than `passwords.minLength` code points (default 8, never below 8): `auth.password.too_short`;
- absurdly long input: `auth.password.too_long`;
- one of ~500 common passwords (English and Spanish) or a repeated pattern, only while `passwords.rejectCommon` is `true` (the default is `false`): `auth.password.too_common`;
- the user's own e-mail address: `auth.password.same_as_email`.

The framework's default, which `sb new` writes, is "at least 8, anything goes". An app that wants more raises it:

```ts
// config/auth.ts
passwords: { minLength: 12, rejectCommon: true },
```

The length floor, the 1024 ceiling and "not your e-mail" always apply. The pages the app ships (owner setup, invitation, register, reset, change password) show the server's own message, with the app's `minLength`: no page has a length of its own. Apps created before 0.1.20 get `rejectCommon` in their `config/auth.ts` schema from `sb upgrade` (the schema drops keys it does not declare). From 0.1.24 the default is 8 / any password: `sb upgrade` turns a `config/auth.ts` that still has exactly the old defaults (`minLength: 12, rejectCommon: true`, as `sb new` and the 0.1.20 codemod wrote them) into `minLength: 8, rejectCommon: false`; any other value is the app's own choice and is left as it is.

You can use the hasher and the policy directly:

```ts
import { authTokens, checkPassword } from '@solobrand/auth';

const problems = checkPassword(plain, { minLength: 12, rejectCommon: true }); // [] when acceptable
const hasher = app.make(authTokens.hasher);
const hash = await hasher.hash(plain);
await hasher.verify(plain, hash);  // constant time
hasher.needsRehash(hash);          // true when weaker than the config
```
