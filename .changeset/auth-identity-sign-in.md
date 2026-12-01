---
'@solobrand/auth': patch
---

`beginIdentity` / `completeIdentity`: an app's users sign in with Google or a one-time email link through SoloBrand (`identity.login` → visitor comes back with a one-time code → `identity.verify`), without an OAuth client or secret in the app. The state lives in a `__Host-sb_identity` cookie of the visitor; the code is redeemed once from the app's server. Takes anything with `services.call` (the platform client fits).
