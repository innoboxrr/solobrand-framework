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
