---
"@solobrand/cli": patch
---

The app template's `generateAppKey()` draws again when random bytes spell a word that `isStrongAppKey` refuses («xxx», «todo», «your»…; about 1 key in 800). Before, a test app could get such a key and answer 500 `app.errors.app_key_missing` at random. `sb new` already redrew its keys.
