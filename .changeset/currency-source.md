---
'@solobrand/platform': patch
---

Currencies that change at runtime (P24-136): `currencySourceToken` lets the app or a plugin say its
base and display currencies (a setting the owner edits, not app.json); the cron's
`refreshExchangeRatesOf` asks it before app.json's `currency`. `currenciesView(ctx, db, fallback)`
builds the public answer (`{ base, display, rates[+stale] }`) and refreshes old rates in the
background (`waitUntil`), keeping the last ones on failure. `appCurrencyOf(container, fallback)`.
