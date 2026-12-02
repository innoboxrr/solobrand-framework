---
'@solobrand/plugins': minor
---

Contracts between plugins (P24-141.1): `plugin.json` declares `provides` (contract → version) and `consumes` (contract → range, or `{ range, optional }`); the composition fails when a required contract has no provider in range, or when the code's `provides: [provide(contract, impl)]` differs from the manifest. At run time `contractsToken` answers the active implementations of the same major; the app can provide contracts to its plugins with `pluginsProvider({ provides })`.
