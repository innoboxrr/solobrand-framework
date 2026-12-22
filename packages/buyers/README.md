# @solobrand/buyers

An app's buyers, apart from its team: sign-in by e-mail link or Google through SoloBrand (`identity.*`), their own session cookie, `requireBuyer` for the app's buyer routes, and `user.registered` to the CRM only when the app turned it on.

Docs: `docs/en/buyers.md` (es: `docs/es/buyers.md`).

With the app's MCP on for customers, a buyer connects their own assistant by OAuth: `buyersProvider` binds
`oauthBuyersToken` (`@solobrand/auth`) and the consent page of `appMcp({ oauth: true })` signs them in with the
same accounts, `admit` and mail. `currentBuyer(ctx)` answers them there too.

## Status

- **Implemented**: the `buyers` and `buyer_sessions` tables (`buyerMigrations`), sign-in through
  SoloBrand identity (`identity.login` / `identity.verify`) by e-mail link or Google, the
  `sb_buyer` session cookie, `buyersProvider` (`/api/buyer/access/*`, `/logout`, `/me` GET/PUT,
  `landing`, `sessionDays`, `throttle`), `requireBuyer` / `currentBuyer`, blocking
  (`setBuyerBlocked` ends every session), `safeNext`, `forgetLinkedIdentity`, and
  `user.registered` to the CRM only when `events.enabled('user.registered')` is true.
- **Tested**: 10 tests here, end to end through the real kernel and db with a fake SoloBrand
  identity: Google and e-mail link, repeat sign-in, foreign browser / unverified / failed verify /
  foreign `next`, identity not linked, signed-out 401 and logout, profile edits (E.164, CSRF),
  blocking, and the CRM event off by default and once when on.
- **Left**: an app switch to close buyer sign-in for B2B stores (P24-137) lives in the app, not here.
