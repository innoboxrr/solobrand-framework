---
'@solobrand/cli': patch
'@solobrand/generator': patch
---

`sb upgrade` from 0.1.x to 0.2.x works, and its baseline covers plugins. The 0.2.0 codemod read the generator inside the OLD `sb` (already loaded and cached: 0.1.x has no `actionsBaselineFor`), so every upgrade from 0.1.x failed with «actionsBaselineFor is not a function» and left the app on 0.2.0 without the codemod. The baseline is now computed in a fresh Node process, and the codemod is registered again under 0.2.1 (same module, idempotent) for the apps it failed on. The write lock of `sb verify --strict` (M8) also covers the routes a plugin registers in `routes` / `publicRoutes` of `plugins/<id>/app/` (the same ones the contract test mounts), so the baseline `sb upgrade` writes holds them, and an app with plugins does not fail its contract test right after the upgrade.
