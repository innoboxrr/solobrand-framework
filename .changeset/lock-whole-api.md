---
'@solobrand/generator': patch
'@solobrand/cli': patch
---

The action lock covers the whole API. `app/kernel.ts` exports `appRoutes(router)` and mounts it; the generated contract test mounts that same function, so a business module's routes, a provider's and the doors are checked at run time too (before, only `app/routes/index.ts`). `sb verify --strict` fails when the kernel mounts its routes any other way (`generator.finding.routes_not_mounted`) and locks the routes of modules, of any function that takes `router: Router` and of `registry.routes(fn)` across `app/**`. `sb upgrade` moves the kernel's routes into `appRoutes` without changing them, and adds to the baseline the write routes of modules and providers that are not actions yet (it only shrinks from there); it names those it cannot read, to be written literally or exempted with a reason.
