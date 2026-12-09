---
"@solobrand/core": patch
"@solobrand/cli": patch
---

P24-172 (framework part): the APP_KEY rule lives in one place. `@solobrand/core` exports `isStrongAppKey`, `generateAppKey` (draws again until the key passes) and `APP_KEY_RULES`, and publishes the same rule as data with vectors in `@solobrand/core/app-key-rules.json` (contract `app-key-rules@1`), so SoloBrand's key generator can prove it uses it. The rule is unchanged (not relaxed). `sb new` / `sb dev` draw with it, and the template's `app/support/appKey.ts` re-exports it for new apps; existing apps keep their own copy.
