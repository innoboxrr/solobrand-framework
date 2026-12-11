---
"@solobrand/plugins": patch
---

The 409 that refuses a plugin with unlinked SoloBrand services names them for people, never by id (owner's rule): `plugins.errors.service_unlinked` lists their names from `plugins.service.<id with _>` in the app's lang (es and en), and without every name it says `plugins.errors.service_unlinked_unnamed` (how many, no ids). `params.services` keeps the ids (comma-separated) for a screen; `params.service` is gone. `RegistryOptions.serviceName` resolves the names.
