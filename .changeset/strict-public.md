---
"@solobrand/generator": patch
"@solobrand/cli": patch
"@solobrand/buyers": patch
---

`sb verify --strict` (SoloBrand's push check) judges every file of app/ as errors (P24-180): a hand route outside `auth`/`buyer` or a FormRequest whose `authorize` returns `true` must be listed in the new app.json `public` (`routes: ["GET /api/health", …]`, `requests: [...]`); the finding prints the exact entry. Routes are named with the group prefixes of their file. `// @public` is gone: app.json is the one place. `@solobrand/buyers` registers a `buyer` middleware (401 `buyers.signed_out` without a buyer), which the checks count as signed in. `sb new`'s app.json lists `GET /api/health`; the golden runs verify and guard with `--strict`.
