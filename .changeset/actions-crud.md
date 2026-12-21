---
'@solobrand/generator': minor
'@solobrand/actions': minor
'@solobrand/http': minor
---

The generated CRUD becomes declared actions (M5 of «las apps nacen con MCP»). `sb generate` now also writes `app/actions.generated.ts`: every `index`/`show`/`store`/`update`/`destroy` of app.json as an action (`bookings.list_bookings`, `bookings.create_booking`…, with its risk, undo and who), run by its own FormRequest through `formRequestAction` — the same `runFormRequest`, policy, rules, owner filter and huecos as the screen route. Nothing changes on screen: same routes, same answers. Apps need `@solobrand/actions` in their dependencies (`sb upgrade` adds it). `@solobrand/http` exports `runFormRequest`; `@solobrand/actions` adds `who.user` and handlers that validate their own input.
