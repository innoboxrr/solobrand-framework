---
'@solobrand/generator': minor
---

The «every route that writes is an action» lock (M8): under `sb verify --strict` (SoloBrand's push check) a `post`/`put`/`patch`/`delete` route in `app/routes` that is not an action's `screenAction(…)` (the CRUD's `resource` already is one) fails with `write_route_not_action`, unless app.json lists it in the new `actions_exempt` with its reason (a provider's webhook) or `.solobrand/actions-baseline.json` lists it (apps that predate actions; `sb upgrade` writes it, and it only shrinks). New `FindingKind` `write_route_not_action`.
