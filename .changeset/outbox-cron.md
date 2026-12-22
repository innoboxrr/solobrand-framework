---
'@solobrand/platform': patch
'@solobrand/plugins': patch
---

Fix: the cron never sent the CRM events kept in the outbox. `flushPlatformOutboxOf(app)` looked for the outbox before the app had booted and returned without doing anything, so an event SoloBrand did not take at once stayed there. After upgrading, the first ticks send what each app had kept in the last 72 hours (50 per tick, with their original dates). Older ones are not sent, so that they do not set off flows for something long gone or bring back someone who asked to be forgotten: their contact and data are erased, only type, id and dates stay, marked `expired`, and the app's owners get an e-mail with how many (`platformProvider({ outboxMaxAgeDays, owners })`; by default, `APP_MANAGERS`). A tick with nothing to do now costs one question to D1 per job and does not boot the app.
