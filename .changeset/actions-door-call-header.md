---
'@solobrand/actions': patch
'@solobrand/platform': patch
---

Door A ties what an action spends to its signed call: inside `actions.run`, every `services.call` of that request (also what it leaves for `waitUntil`, and on a preview) carries `X-SoloBrand-Call` with the id SoloBrand signed, and `capabilities.actions.call_header: true` says so. The mark lives on the request's container, set only by door A after the signature and the id are checked; it is not a client option. A 409 (`conflict`, also `rate_limited`/`unavailable`) with the app's own text keeps its per-field `errors`, translated with the app's texts and `attribute`, like the kernel; who-may and does-it-exist answers stay generic.

Security fix: an action `who: { buyer, scope }` no longer lets a team user holding that scope run it (their id would have been read as a buyer's); the scope is what a key needs, never who may. Found by 7.32, published in 0.2.3.
