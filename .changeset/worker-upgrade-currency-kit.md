---
'@solobrand/cli': patch
'@solobrand/platform': patch
'@solobrand/react': patch
---

`sb upgrade` brings the exchange-rates cron to existing apps (P24-136): a codemod of
`@solobrand/cli` 0.1.18 replaces `src/worker.ts` when it is one the template shipped, patches it
when it has the app's own jobs (keeping them), and otherwise leaves it with `UPGRADE-0.1.18.md`
saying what to add.

Fix: the template's daily cron of 0.1.15–0.1.17 resolved the database before the app booted, so
the rates job always skipped. `refreshExchangeRatesOf` now boots the app first and takes the
database as a function (`() => app.make(dbTokens.database)`).

New in `@solobrand/react`: `useCurrencies(url)`, `<Converted>`, `<ChargedIn>`, `loadCurrencies`,
`resetCurrencies` — a visitor's currency over `currenciesView` (only fetch and localStorage; texts as
props). `@solobrand/react` now depends on `@solobrand/core`.
