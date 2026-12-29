# @solobrand/core

## 0.2.20

## 0.2.19

### Patch Changes

- f3f491f: The plugins' states are read from the database once per request instead of once per question: routes, actions, contracts, settings and listeners of a request share one view, which dies with it, so turning a plugin on or off shows on the next request as before. A counter sale of the store went from 69 queries to 40. A tick of the cron does the same. Inside a request, `ctx.app` is that request's view of the application (`ctx.app.make(…)` reaches what is bound on `ctx.container`, and so do the listeners of what it tells). Nothing to change in your app.

## 0.2.18

## 0.2.17

## 0.2.16

## 0.2.15

## 0.2.14

## 0.2.13

## 0.2.12

## 0.2.11

## 0.2.10

## 0.2.9

## 0.2.8

## 0.2.7

## 0.2.6

## 0.2.5

## 0.2.4

## 0.2.3

## 0.2.2

## 0.2.1

## 0.2.0

## 0.1.71

## 0.1.70

## 0.1.69

## 0.1.68

## 0.1.67

## 0.1.66

## 0.1.65

## 0.1.64

## 0.1.63

## 0.1.62

## 0.1.61

## 0.1.60

## 0.1.59

### Patch Changes

- 8afdea6: Security: zod ^4.6.7 (GHSA-mrhx-c7xc-m3w5, memory exhaustion while validating oversized constrained collections; no zod 3 is patched). `ConfigSection` schemas are zod 4 types, so codemod 0.1.59 moves the app's own `zod` to ^4.6.7. `@solobrand/react` accepts react-router-dom `^6.28.0 || ^7.18.7` (6.x has unpatched advisories, among them an open redirect through `\` in `<Link>`/`useNavigate`), and `sb new` writes 7.18.7; an existing app moves when it is ready. cross-spawn fixed in the lockfile.

## 0.1.58

## 0.1.57

## 0.1.56

## 0.1.55

## 0.1.54

## 0.1.53

## 0.1.52

## 0.1.51

## 0.1.50

## 0.1.49

## 0.1.48

## 0.1.47

## 0.1.46

## 0.1.45

## 0.1.44

## 0.1.43

## 0.1.42

## 0.1.41

## 0.1.40

## 0.1.39

## 0.1.38

## 0.1.37

## 0.1.36

### Patch Changes

- dfbeb8b: P24-172 (framework part): the APP_KEY rule lives in one place. `@solobrand/core` exports `isStrongAppKey`, `generateAppKey` (draws again until the key passes) and `APP_KEY_RULES`, and publishes the same rule as data with vectors in `@solobrand/core/app-key-rules.json` (contract `app-key-rules@1`), so SoloBrand's key generator can prove it uses it. The rule is unchanged (not relaxed). `sb new` / `sb dev` draw with it, and the template's `app/support/appKey.ts` re-exports it for new apps; existing apps keep their own copy.

## 0.1.35

## 0.1.34

## 0.1.33

## 0.1.32

## 0.1.31

## 0.1.30

## 0.1.29

## 0.1.28

## 0.1.27

## 0.1.26

## 0.1.25

### Patch Changes

- sb build reads the app's @solobrand/core version from disk (node_modules walk), so a core whose exports lacks "./package.json" no longer yields `framework: @solobrand/core@0.0.0` in bundle.json (the console rejected plugins for it). Every @solobrand/\* package now exports "./package.json".

## 0.1.24

## 0.1.23

## 0.1.22

## 0.1.21

## 0.1.20

## 0.1.19

## 0.1.18

## 0.1.17

## 0.1.16

## 0.1.15

## 0.1.14

## 0.1.13

## 0.1.12

## 0.1.11

## 0.1.10

### Patch Changes

- d5e9eda: Money and exchange rates (P24-136 F1). `@solobrand/core` adds `Money` (`{ minor, currency }` in the ISO 4217 minor unit), `convert()` for display only (integer math, a direct, inverse or cross rate), `formatMoney()`, `displayPrice()` (`≈` with the original and the rate date) and `roundPrice()` for generated price lists. `@solobrand/platform` adds the `exchange_rates` table to `platformMigrations` (run your migrations), `refreshExchangeRates()` for your cron (asks SoloBrand's free `fx.rates` once a day and keeps the last rates on failure) and `readExchangeRates()`. Nothing changes until you use them.

## 0.1.9

## 0.1.8

## 0.1.7

## 0.1.6

### Patch Changes

- 6232093: A plugin's `lang/es.json` and `lang/en.json` are composed by `sb generate` (Worker: `plugins.messages`, registered by `pluginsProvider`; browser: `messages` on each `webPlugins` entry). Keys must start with the plugin's module and exist in both languages. A text the app already has in its own `lang/` wins. `Translator.has(locale, key)` is new (optional in the contract). Apps that listed plugin texts by hand can drop that wiring after `sb generate`.

## 0.1.5

## 0.1.4

## 0.1.3

## 0.1.2

## 0.1.1

## 0.1.0

First public release of the SoloBrand framework. Start a new app with `npx @solobrand/cli new my-app`.
