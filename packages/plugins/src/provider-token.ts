/** The plugin registry's container token (its own module: provider.ts and actions.ts both need it). */
import { token, type Token } from '@solobrand/core';
import type { PluginRegistry } from './registry.js';

export const pluginsToken: Token<PluginRegistry> = token<PluginRegistry>('plugins.registry');
