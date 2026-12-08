---
"@solobrand/platform": patch
"@solobrand/cli": patch
---

P24-167: owner-access@1 lives in the framework. `@solobrand/platform/owner-access` exports `ownerAccess(team)`: `manifest(ctx)` for `GET /.well-known/solobrand.json` and `handle(ctx)` for `POST /api/solobrand/owner-access` — key, signature on the raw body, body limit, `v`, `id`, op dispatch, every error code, and `owners.access_link` through `@solobrand/auth` (https check, 503 `no_app_url`, 404 `unknown_op` without the method). The app gives only `listOwners`, `createInvitation`, `listInvitations`, `revokeInvitation` and `auditAccessLink`. Apps with their own copy keep working (same contract); moving to the export is deleting the copy (docs/es/owner-access.md, «En la app»). `sb upgrade` also raises `app.json`'s `"framework"` to `^<target>` when its range fell behind (and regenerates for it).
