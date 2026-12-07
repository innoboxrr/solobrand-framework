---
'@solobrand/auth': patch
'@solobrand/react': patch
'@solobrand/cli': patch
---

«Forgot password» works on Cloudflare. The reset API moves to `POST /auth/password/reset` (same
name `auth.reset-password`, same body): it shared its path with the page the e-mail links to,
`/auth/reset-password`, which `run_worker_first` keeps out of the Worker, so the POST hit the static
assets and answered 405 once deployed (and in `sb dev`). `@solobrand/react`'s `resetPassword` calls
the new path; the e-mail link is still `/auth/reset-password`. An app that mounted
`POST /auth/password/reset` itself as a workaround keeps its route (the framework skips its own).
The "account exists" and "password changed" e-mails now link to the SPA pages `/login` and
`/forgot-password` (they pointed to `/auth/login` and `/auth/forgot-password`, which reach the Worker
and answer 404). `AUTH_PAGES` (auth) lists the linked pages; `reachesWorker` (cli) answers whether a
path reaches the Worker under a `run_worker_first` list, and a test composes both with every auth route.
