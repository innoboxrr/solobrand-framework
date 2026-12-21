# @solobrand/plugins

Plugins and themes inside an app (`plugin@1`, `theme@1`): manifests, dependency resolution,
activation without a rebuild, settings with encrypted secrets, and the provider that gates every
plugin route and listener on its state.

Part of the [SoloBrand framework](../../README.md). Public API: `src/index.ts`. Guide:
[docs/es/plugins.md](../../docs/es/plugins.md) · [docs/en/plugins.md](../../docs/en/plugins.md).

```ts
import { pluginsProvider } from '@solobrand/plugins';
import { plugins } from '../app/plugins.generated.js'; // written by `sb generate`

pluginsProvider({ set: plugins, authorize: (ctx) => isAdministrator(ctx.user), adminMiddleware: ['auth'] });
```

## Status

- **Implemented**: actions (`plugin.json` → `actions`, code in `AppPluginEntry.actions`, `PluginSet.actions`,
  routes mounted through the action runner, `pluginActionActive` for the app's runner; M9, `src/actions.test.ts`); scheduled tasks (`AppPluginEntry.scheduled`, `runPluginTasks` from the app's cron, only while active; P24-127, `src/tasks.test.ts`); `plugin@1` / `theme@1` manifests (zod, translated issues), semver ranges,
  resolution (target app and version, framework, dependencies, cycles, order), `definePlugins`
  (re-checked at boot, migration names carry the module prefix), the registry over
  `_plugin_states` (activate/deactivate both ways, settings validated, secrets AES-GCM-256 with
  an HKDF key from `APP_KEY`), `pluginsProvider` (`plugin:<id>`, gated routes and listeners,
  `/api/plugins/active`, admin routes only with `authorize`). The generator writes the
  composition; `sb make:plugin` / `sb make:theme` scaffold.
- **Tested**: 87 tests here (99.7 % lines), end to end through the real kernel, db and
  validator; plus the generator's composition (including importing what it writes) and the CLI.
- **Left**: the SoloBrand marketplace that installs a plugin into a hosted app (P24-116) and
  updating a modified app with a three-way merge (P24-117) live in SoloBrand, not here.
