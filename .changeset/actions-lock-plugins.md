---
'@solobrand/generator': minor
'@solobrand/plugins': minor
---

The action contract test now covers plugins (the lock at run time, SB·6b): `tests/actions.contract.test.ts` joins the app's actions with every plugin's (`plugins.actions`) and registers every plugin route exactly as `pluginsProvider` mounts it (`registerPluginRoutes`, new in `@solobrand/plugins`, which the provider itself now uses), so a plugin's hand route that writes without an action fails the app's tests.
