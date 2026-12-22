---
'@solobrand/generator': patch
---

`app.json` takes `storage.public`, the bucket's key prefixes served to anyone (each ends in `/`, nothing odd in it). Under `sb verify --strict` a new finding, `storage_exposed`, refuses: `servePublic` without that list; the bucket binding read from the environment (`env.FILES`, `env['FILES']`, destructured), or an environment name the check cannot read; `new Response(object.body)` of a `storage.get(…)` (use `servePrivate`); and `servePrivate` of a literal key under a public prefix. The binding is the one wrangler declares (`r2_buckets`).
