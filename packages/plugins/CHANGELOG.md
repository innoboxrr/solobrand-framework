# @solobrand/plugins

## 0.1.5

### Patch Changes

- @solobrand/core@0.1.5
- @solobrand/db@0.1.5
- @solobrand/http@0.1.5
- @solobrand/validation@0.1.5

## 0.1.4

### Patch Changes

- cc26c50: **Plugins and themes inside an app (`plugin@1`, `theme@1`).** New package `@solobrand/plugins`: a plugin is a whole module in `plugins/<id>/` with a `plugin.json` (id, version, targets, framework, requires, permissions, settings with `secret`, services, events), a theme lives in `themes/<id>/`. Installing is copying the folder and rebuilding; activating and deactivating is a row in `_plugin_states` (no rebuild): an inactive plugin's routes answer 404 and its listeners do not run. `pluginsProvider({ set, authorize })` mounts every plugin's routes behind `plugin:<id>`, gates its listeners, exposes `GET /api/plugins/active` and, only with `authorize`, the admin routes (list, activate, deactivate, settings). Activation respects `requires` both ways; secret settings are AES-GCM encrypted with a key derived from `APP_KEY` and never returned. `sb generate` reads the manifests, checks that they fit the app (target, versions, dependencies, cycles) and writes `app/plugins.generated.ts` (+ `web/src/` and `shared/` when a layer exists); an app without `plugins/` or `themes/` generates exactly what it did before. `sb make:plugin <publisher.app.module>` and `sb make:theme` scaffold one and wire `pluginMigrations` into `database/index.ts`. Messages es/en; docs `plugins.md`.
  - @solobrand/core@0.1.4
  - @solobrand/db@0.1.4
  - @solobrand/http@0.1.4
  - @solobrand/validation@0.1.4
