---
'@solobrand/generator': patch
'@solobrand/cli': patch
---

`sb new` starts with `"storage": { "public": [] }`: nothing in the bucket is public. The template's storage provider passes app.json `storage.public` to `storageProvider`, and the generated contract test checks it at run time (each declared prefix public, anything else and `..` not). `sb upgrade` wires the list into a provider of the shape `sb new` wrote, and writes the empty list into an app.json that has none only when no code calls `servePublic`; an app that serves files declares its prefixes by hand (`sb verify --strict` says where).
