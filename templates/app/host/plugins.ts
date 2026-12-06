/** Host part `plugins` 1.0.0: what a plugin's web half exports, and the ones registered (web/src/plugins.ts). */
import { hostCheck, type HostPlugins } from '@solobrand/plugins';
import { webModules } from '../web/src/plugins.js';

export { webModules };
export type { WebPluginEntry } from '../web/src/plugins.js';

hostCheck<HostPlugins>({ webModules });
