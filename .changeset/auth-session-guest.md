---
'@solobrand/auth': patch
'@solobrand/react': patch
---

`GET /auth/session` (named `auth.session`): who is signed in, for pages that may be public. It
answers like `/auth/me` for a signed-in principal and `200 { user: null, via: null, scopes: [] }`
for a guest; a Bearer token that does not authenticate is still a 401. `AuthProvider` loads it
instead of `/auth/me`, so a public page no longer leaves a red 401 in every visitor's console
(PageSpeed flags it). Against a server without it (404) it falls back to `/auth/me`. `/auth/me`
keeps its 401 for guests: apps and their tests rely on it.
