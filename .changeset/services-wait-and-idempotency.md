---
"@solobrand/platform": patch
---

**`services.call` takes `idempotencyKey`, and `services.wait()` reads a slow operation.** A request to SoloBrand is cut at 10 s; until now a slow service answered `platform.unavailable` and the app could not read what SoloBrand had already done (and charged). `services.call(name, input, { idempotencyKey })` sends the key in the input, so the same key twice is ONE operation on SoloBrand (one hold, one charge) and a call cut by the timeout can be repeated safely; a bad key answers `platform.idempotency_invalid` without a request. `services.wait(operationId, { timeoutMs?, intervalMs? })` polls the free `operations.get` until the operation succeeds (its value), fails (its error, mapped like any service error) or `timeoutMs` passes (`platform.pending` with `{operation_id}`). New messages `platform.pending` and `platform.idempotency_invalid` (es, en). Nothing to change in an app that does not use them.
