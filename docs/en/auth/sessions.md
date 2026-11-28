---
title: Sessions
---

# Sessions

Browsers sign in with a cookie session. The cookie holds an opaque random token; the database stores only its hash; and the session is rotated on login, expired when idle and expired again after a fixed lifetime. You configure the lifetimes; you never write session code.

## How sessions work

A successful `POST /auth/login` (see [Registration and login](./registration)) calls the session manager's `login()`. It:

1. creates a 32-byte random session token and a CSRF token bound to it;
2. stores the **SHA-256** of both in `sessions` (`id_hash`, `csrf_hash`, with `user_id`, `ip`, `user_agent`, `last_seen_at`, `expires_at`);
3. deletes any previous session of this browser in the same D1 batch;
4. queues the `Set-Cookie` line, which the `auth.cookies` global middleware writes onto the response along with the new `X-CSRF-Token` header.

On every later request the session guard hashes the cookie, looks the row up and checks both expiries. A leaked `sessions` table leaks no usable cookie.

You rarely need the manager yourself, but it is in the container:

```ts
import { authTokens } from '@solobrand/auth';

const sessions = ctx.container.make(authTokens.sessions);

await sessions.login(ctx, user);             // rotates; sets ctx.user
const csrf = await sessions.csrfToken(ctx);  // the CSRF token of this session
```

## Cookies

The session cookie is:

```http
Set-Cookie: __Host-sb_session=<token>; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=…
```

- `HttpOnly`: page scripts cannot read it.
- `Secure` and the `__Host-` prefix: sent over HTTPS only, and no `Domain` may be set, so a sibling subdomain can neither read nor plant it.
- `SameSite=Lax` by default; set `session.sameSite: 'Strict'` in `config/auth.ts` to stop it on top-level cross-site navigations too.
- A cookie that names no live session is cleared on the response that sees it (`Max-Age=0`).

Cookie-authenticated writes must also send the CSRF token in `X-CSRF-Token`; see [Security](../security#csrf).

## Lifetime and rotation

```ts
// config/auth.ts
session: { idleMinutes: 120, absoluteDays: 30, sameSite: 'Lax' },
```

- **Idle expiry**: a session not used for `idleMinutes` is dead. `last_seen_at` is written at most once a minute, so busy sessions don't write on every request.
- **Absolute expiry**: `absoluteDays` after login the session is dead, however active.
- **Rotation**: every login issues a new session id and deletes the old one, so a session id an attacker planted before login (session fixation) is worthless. Changing the password also rotates the current session.

`DatabaseSessionManager` also has `pruneExpired()`, which deletes every idle or absolutely expired row and returns how many. Nothing schedules it for you yet.

## Logout

```http
POST /auth/logout        # this session (session principals only)
POST /auth/logout-all    # every session of the user
```

Both need the CSRF header. In code:

```ts
await sessions.logout(ctx);
const closed = await sessions.logoutEverywhere(user.id); // → number of sessions deleted
```

After logout the old cookie is useless even if someone copied it: its row is gone. A [password reset](./password-reset) and a password change also delete the user's sessions.
