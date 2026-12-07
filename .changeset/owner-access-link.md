---
'@solobrand/auth': patch
---

`accounts.issuePasswordResetLink(userId, { origin })` returns the «forgot password» link (one use,
reset TTL, older links spent, every session closed on use) instead of mailing it, for owner-access
`owners.access_link`. Links are never built from a localhost `APP_URL` for a deployed request:
`POST /auth/forgot-password` answers 503 `auth.app_url_missing` and mails nothing until `APP_URL` is
set to the app's public origin. Nothing to change in apps that already have `APP_URL`.
