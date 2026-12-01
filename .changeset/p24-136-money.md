---
"@solobrand/core": patch
"@solobrand/platform": patch
---

Money and exchange rates (P24-136 F1). `@solobrand/core` adds `Money` (`{ minor, currency }` in the ISO 4217 minor unit), `convert()` for display only (integer math, a direct, inverse or cross rate), `formatMoney()`, `displayPrice()` (`≈` with the original and the rate date) and `roundPrice()` for generated price lists. `@solobrand/platform` adds the `exchange_rates` table to `platformMigrations` (run your migrations), `refreshExchangeRates()` for your cron (asks SoloBrand's free `fx.rates` once a day and keeps the last rates on failure) and `readExchangeRates()`. Nothing changes until you use them.
