---
'@solobrand/cli': patch
'@solobrand/generator': patch
---

`sb upgrade` leaves no stale `app/plugins.generated.ts` or `.solobrand/manifest.json`. It reads the
version of the `sb` running it before the install (the app's own `sb` had its package.json replaced
on disk while the old code stayed loaded, so it regenerated in process with the old generator and
stamped the old version). An app with no model yet, as `sb new` leaves it, now regenerates its
plugin composition and manifest (`sb generate --plugins`) instead of nothing; `composeAppPlugins`
stamps the manifest with its version when the composition is all the app generates.
