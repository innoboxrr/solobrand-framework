---
title: Workers runtime and D1
tags: [workers, d1, runtime, node]
---
# Pitfalls: Workers runtime and D1

- **Node APIs in app code.** No `fs`, `path`, `Buffer` or `process` on Workers; use WebCrypto, `fetch`, `Request`/`Response`.
- **Native dependencies.** They do not run on Workers.
- **Raw SQL with string concatenation.** Use the query builder or bound parameters.
- **Editing an applied migration.** Add a new one; D1 keeps the history.
- **Secrets in app.json or wrangler config.** Secrets go to SoloBrand's secret store.
