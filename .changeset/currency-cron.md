---
'@solobrand/platform': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

Exchange rates without patches (P24-136): `app.json` accepts `currency` (`{ "base": "MXN", "display": ["USD", "EUR"] }`,
ISO 4217) and the daily cron of new apps' `src/worker.ts` refreshes those rates from SoloBrand's
`fx.rates` service. New in `@solobrand/platform`: `readAppCurrency(spec)` and
`refreshExchangeRatesOf(app, db, currency)`, which skips (never fails) without a currency, without
display currencies, without a database or with the app not linked to SoloBrand.

Existing apps: add `currency` to app.json and, in `src/worker.ts`'s daily cron,
`refreshExchangeRatesOf(app, app.make(dbTokens.database), readAppCurrency(spec))` with
`import spec from '../app.json'` (or create a new app and copy its `src/worker.ts`).
