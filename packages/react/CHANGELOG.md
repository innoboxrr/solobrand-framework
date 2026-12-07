# @solobrand/react

## 0.1.20

### Patch Changes

- @solobrand/core@0.1.20

## 0.1.19

### Patch Changes

- @solobrand/core@0.1.19

## 0.1.18

### Patch Changes

- 2568d27: `sb upgrade` brings the exchange-rates cron to existing apps (P24-136): a codemod of
  `@solobrand/cli` 0.1.18 replaces `src/worker.ts` when it is one the template shipped, patches it
  when it has the app's own jobs (keeping them), and otherwise leaves it with `UPGRADE-0.1.18.md`
  saying what to add.

  Fix: the template's daily cron of 0.1.15–0.1.17 resolved the database before the app booted, so
  the rates job always skipped. `refreshExchangeRatesOf` now boots the app first and takes the
  database as a function (`() => app.make(dbTokens.database)`).

  New in `@solobrand/react`: `useCurrencies(url)`, `<Converted>`, `<ChargedIn>`, `loadCurrencies`,
  `resetCurrencies` — a visitor's currency over `currenciesView` (only fetch and localStorage; texts as
  props). `@solobrand/react` now depends on `@solobrand/core`.

  - @solobrand/core@0.1.18

## 0.1.17

## 0.1.16

## 0.1.15

## 0.1.14

## 0.1.13

## 0.1.12

## 0.1.11

## 0.1.10

## 0.1.9

## 0.1.8

## 0.1.7

## 0.1.6

## 0.1.5

## 0.1.4

## 0.1.3

## 0.1.2

## 0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
