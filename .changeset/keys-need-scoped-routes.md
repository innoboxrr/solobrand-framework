---
'@solobrand/auth': patch
'@solobrand/http': patch
'@solobrand/generator': patch
---

A key only enters routes that ask for a scope (P26-22-F2). With API tokens on, `auth` and `verified` now answer 403 (`auth.tokens.route_needs_scope`) to a key (`via: 'token'`) on a route that does not ask for `auth:token` or any `scope:<x>` (on the route or its group); before, any key entered any `auth` route whatever its scopes. Sessions, `/mcp` and door A are unchanged. `RouteInfo` gains `middleware` (the route's named middleware). Generated CRUD routes of an action with a scope now carry `scope:<x>`. `/auth/me` no longer takes keys.
