---
'@solobrand/plugins': patch
'@solobrand/platform': patch
'@solobrand/auth': patch
'@solobrand/http': patch
'@solobrand/cli': patch
---

P24-249, four defaults born closed: a plugin's routes outside /api/public and /api/buyer get `auth` unless their group signs in (`publicRoutes` is the explicit exception); owner-access runs each call `id` once (409 `owner_access.replayed` for a replay within 600 s); API tokens exist only when app.json declares them (`tokens.enabled`: no /auth/tokens, no bearer sign-in; codemod 0.1.62 for config/auth.ts; `TokenManager.revokeAll` in the contract); a response to a signed-in request without its own Cache-Control gets `private, no-store`.
