---
'@solobrand/generator': patch
'@solobrand/cli': patch
---

P24-177: a fresh `sb new` app is green as created — app.json with no model is valid (`no_models` is gone), `sb new` runs `sb generate` on the new app.json so the copied manifest and generated files match it, and `sb doctor` no longer warns about a missing SOLOBRAND_DEPLOY_TOKEN (only `sb deploy` reads it; SoloBrand apps deploy with a push).
