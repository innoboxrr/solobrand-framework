---
'@solobrand/actions': minor
'@solobrand/platform': minor
---

Door A, `actions@1` (M10): `solobrandActions({ actions, actor })` from `@solobrand/actions` is the signed endpoint (`POST /api/solobrand/actions`) through which SoloBrand's MCP, orb and flows list (`actions.list`) and run (`actions.run`) the app's actions, as the app's active owner via SoloBrand, through the same runner: surface `solobrand`, permissions, two-step confirmation, idempotency, credits with a daily cap per person, audit with the actor and the call id. Signed like owner-access@1 with its own key, `SOLOBRAND_ACTIONS_KEY` (never equal to the owner-access one), one-use call ids, body read up to 64 KiB, `secret` outputs redacted (what leaves ends in a model), nothing logged. `catalogEntry(decl)` is the catalog's serializer. `@solobrand/platform` adds `claimSignedCall` (the one-use ledger every signed door shares) and `ownerAccess(team, { capabilities })` so that `capabilities.actions` appears in `/.well-known/solobrand.json`.
