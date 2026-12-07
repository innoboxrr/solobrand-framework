---
'@solobrand/auth': patch
'@solobrand/react': patch
---

`GET /auth/csrf` answers `204` with no token to a guest (no session) instead of `401`. The React API
client asks for it before the first POST of a public form (forgot password, register), which left a
red 401 in every visitor's console (PageSpeed flags it). The client already treated "no token" as a
guest, with either answer.
