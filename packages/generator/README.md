# @solobrand/generator

app.json to code: manifest with hashes, huecos, verify/guard/audit/fix.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

## Status — backend pieces (F4, backend sub-front)

`src/pieces/backend/` exports `backendPieces`: migration, model, FormRequests with huecos,
policy (deny by default), routes behind `auth`, factories and generated tests per model, plus
the app-level helpers and indexes. Implemented and tested (snapshots, `tsc --noEmit` of the
generated app, and an e2e run of the generated tests against the real kernel, auth and D1).
SEC-009 is closed on this side: the pieces refuse unsafe names and paths on their own,
whatever `parseSpec` lets through. Details, conventions and what is left:
[`src/pieces/backend/README.md`](src/pieces/backend/README.md).

