---
'@solobrand/actions': minor
---

`@solobrand/actions` keeps what it must in the app's D1 (M3): `d1ActionStores(db)` gives the runner its audit (`sb_action_invocations`, redacted), single-use two-step confirmations (`sb_action_confirmations`, only the id's hash is stored) and idempotency keys (`sb_action_idempotency`, 24 h). The tables are created on first use; call `pruneActionTables(db, { now })` from the daily cron (audit kept 90 days).
