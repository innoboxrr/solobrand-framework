/**
 * `@solobrand/plugins/services` (P24-113): a plugin's client for SoloBrand's services.
 *
 *   import { pluginServices } from '@solobrand/plugins/services';
 *   const ai = pluginServices(ctx.container, 'solobrand.ecommerce.ai-search');
 *   const r = await ai.call('ai.chat', { messages }, { idempotencyKey });
 *
 * It only calls a service the plugin declares in its `plugin.json` `services`, and only while the
 * plugin is active; otherwise it answers an error without reaching SoloBrand. Each call carries
 * `X-SoloBrand-Caller: plugin:<id>` so SoloBrand can attribute the spend.
 *
 * This is enforcement on the APP's side: the app's own code (or a plugin that skips this client)
 * can still call any service with the app's token. The real spending boundary stays SoloBrand's:
 * the app's token and CreditService. `sb verify --plugins` flags a plugin that uses the platform
 * client directly or calls a service it does not declare.
 *
 * A subpath because it imports `@solobrand/platform` at runtime; the main entry does not.
 */
import { AppError, err, type Container, type Result } from '@solobrand/core';
import { platformToken, type ServiceCallOptions, type ServiceWaitOptions } from '@solobrand/platform';
import { pluginsToken } from './provider.js';

/** What a plugin's calls are tagged with in `X-SoloBrand-Caller`. */
export const PLUGIN_CALLER_PREFIX = 'plugin:';

export interface PluginServices {
  /** `services.call` of the platform client, for a declared service of an active plugin. */
  call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>, options?: Omit<ServiceCallOptions, 'caller'>): Promise<Result<O>>;
  /** `services.wait` (operations.get is free); only while the plugin is active. */
  wait<O = unknown>(operationId: string, options?: ServiceWaitOptions): Promise<Result<O>>;
}

export function pluginServices(container: Pick<Container, 'make'>, id: string): PluginServices {
  const caller = `${PLUGIN_CALLER_PREFIX}${id}`;
  async function guard(service: string | null): Promise<AppError | null> {
    const registry = container.make(pluginsToken);
    const manifest = registry.manifest(id);
    if (manifest === null) return new AppError('not_found', 'plugins.errors.unknown', { params: { id } });
    if (service !== null && !manifest.services.includes(service)) return new AppError('forbidden', 'plugins.errors.service_undeclared', { params: { id, service } });
    if (!(await registry.isActive(id))) return new AppError('invalid_state', 'plugins.errors.service_inactive', { params: { id, service: service ?? '' } });
    return null;
  }
  return {
    async call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>, options: Omit<ServiceCallOptions, 'caller'> = {}): Promise<Result<O>> {
      const refused = await guard(service);
      if (refused !== null) return err(refused);
      return container.make(platformToken).services.call<O>(service, input, { ...options, caller });
    },
    async wait<O = unknown>(operationId: string, options?: ServiceWaitOptions): Promise<Result<O>> {
      const refused = await guard(null);
      if (refused !== null) return err(refused);
      return container.make(platformToken).services.wait<O>(operationId, options);
    },
  };
}
