---
'@solobrand/http': patch
'@solobrand/plugins': patch
---

The app's daily cron deletes the rate limiters' counters whose window ended (`sb_rate_limits`, `sb_rate_limits_sliding`): nothing removed them before, so the table grew with every visitor. In batches of 500, at most 50 000 rows per table and day, and never a counter that still counts. Nothing to change in the app. For another cron: `pruneRateLimits(db, now)` of `@solobrand/http`.
