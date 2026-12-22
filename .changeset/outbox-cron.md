---
'@solobrand/platform': patch
'@solobrand/plugins': patch
---

Fix: the cron never sent the CRM events kept in the outbox. `flushPlatformOutboxOf(app)` looked for the outbox before the app had booted and returned without doing anything, so an event SoloBrand did not take at once stayed there. After upgrading, the first ticks send what each app had kept (50 per tick, with their original dates). A tick with nothing to do now costs one question to D1 per job and does not boot the app.
