---
'@solobrand/plugins': patch
'@solobrand/platform': patch
'@solobrand/generator': patch
'@solobrand/cli': patch
---

Host 1.1: the optional `currency` part (`@solobrand/host/currency` → `currencies(container)`), for
apps whose owner changes the currency in the panel. The composition exports `hostCurrencies` and
the daily cron uses it before app.json's `currency`, which is only the default
(`refreshExchangeRatesOf(app, db, fallback, source)`; `currenciesView(ctx, db, fallback, source)`).
Precedence: host part → `currencySourceToken` → app.json.

Existing apps: run `sb generate` (or `sb generate --plugins`) and pass `hostCurrencies` from
app/plugins.generated.ts as the 4th argument of `refreshExchangeRatesOf` in `src/worker.ts`.
