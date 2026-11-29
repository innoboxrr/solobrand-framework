# @solobrand/platform

## 0.1.1

### Patch Changes

- `platformProvider()` no longer fails `boot()` without `SOLOBRAND_*` (`strict: true` keeps the check): events go to the outbox or are dropped with a warning, services and mail answer the env error. One client per container, so each request delivers in its own `waitUntil` (`platformExecutionToken`). `flushPlatformOutboxOf(app)` for the cron.
- Updated dependencies
  - @solobrand/auth@0.1.1
  - @solobrand/core@0.1.1
  - @solobrand/db@0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
