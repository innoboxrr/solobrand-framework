---
'@solobrand/core': patch
'@solobrand/http': patch
'@solobrand/plugins': patch
'@solobrand/actions': patch
---

The plugins' states are read from the database once per request instead of once per question: routes, actions, contracts, settings and listeners of a request share one view, which dies with it, so turning a plugin on or off shows on the next request as before. A counter sale of the store went from 69 queries to 40. A tick of the cron does the same. Inside a request, `ctx.app` is that request's view of the application (`ctx.app.make(…)` reaches what is bound on `ctx.container`, and so do the listeners of what it tells). Nothing to change in your app.
