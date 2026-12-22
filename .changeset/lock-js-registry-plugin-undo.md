---
'@solobrand/generator': patch
'@solobrand/cli': patch
---

The action lock reads JavaScript too: under `sb verify --strict`, routes in `.js`, `.mjs`, `.cjs`, `.mts`, `.cts` and `.jsx` files inside `app/` and plugins are locked like TypeScript ones (and the upgrade codemods see them). A provider's `registry.routes(fn)` in the app's code is refused (`generator.finding.routes_outside_kernel`): the contract test never mounts it; put those routes in the kernel's `appRoutes` or a module's `routes`. `src/worker.ts` must answer through the kernel (`generator.finding.worker_not_delegating`): its `fetch` delegates to `kernelFor(env).fetch(…)`, optionally after a `page` of the app whose first statement leaves for anything but GET/HEAD. A module's `routes: someFunction` naming a function of the app that takes `router: Router` is read where it is written instead of refused. An `app.json` action's `undone_by` may name an action of one of the app's plugins with the same `who` (`catalog.delete_product`). The 0.2.7 codemod now says plainly, when `app.json` is invalid, that the routes of modules were not baselined and that the step does not run again.
