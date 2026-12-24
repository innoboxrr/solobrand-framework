/** The plugin registry's container token (its own module: provider.ts and actions.ts both need it). */
import { token, type Token } from '@solobrand/core';
import type { PluginRegistry } from './registry.js';

export const pluginsToken: Token<PluginRegistry> = token<PluginRegistry>('plugins.registry');

/**
 * Plugin id → the middleware its routes name and this app does not have (P24-325). The kernel fills it
 * while it is built; an app without a kernel (the cron's) learns it from one (tasks.ts).
 */
export const pluginsLackingToken: Token<Map<string, readonly string[]>> = token<Map<string, readonly string[]>>('plugins.lacking');
