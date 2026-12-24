---
'@solobrand/actions': patch
'@solobrand/plugins': patch
'@solobrand/generator': patch
---

A plugin's public read may spend the owner's credits, declared with `public_credits: { daily, per_run }` (a store's AI search). The framework holds the cap, in credits, in one statement; the action is born off and whoever administers plugins turns it on accepting a daily maximum (`/api/plugins/:id/public-credits`); at the cap, or when it cannot count, `handle()` still answers, without AI. Fixed ceilings: 300 credits a day per app, 5 per run. A repeated question is answered from memory for 24 hours, uncharged. `sb verify` always lists it. Such a plugin needs `framework` `^0.2.19`.
