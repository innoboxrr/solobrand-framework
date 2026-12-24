/** The plugin registry's container token (its own module: provider.ts and actions.ts both need it). */
import { token, type Token } from '@solobrand/core';
import type { PluginRegistry } from './registry.js';

export const pluginsToken: Token<PluginRegistry> = token<PluginRegistry>('plugins.registry');

/**
 * Bound on a container that lives as long as one run of something that is no request (a tick of the
 * cron): like a request's, its registry reads the plugins' states once (P24-317).
 */
export const oneRunToken: Token<true> = token<true>('plugins.one_run');

/**
 * Plugin id → the middleware its routes name and this app does not have (P24-325). The kernel fills it
 * while it is built; an app without a kernel (the cron's) learns it from one (tasks.ts).
 */
export const pluginsLackingToken: Token<Map<string, readonly string[]>> = token<Map<string, readonly string[]>>('plugins.lacking');
