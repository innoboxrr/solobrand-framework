/**
 * `@solobrand/plugins/services` (P24-113): a plugin's client for SoloBrand's services.
 *
 *   import { pluginServices } from '@solobrand/plugins/services';
 *   const ai = pluginServices(ctx.container, 'solobrand.ecommerce.ai-search');
 *   const r = await ai.call('ai.chat', { messages }, { idempotencyKey });
 *
 * It only calls a service the plugin declares in its `plugin.json` `services`, and only while the
 * plugin is active (`operations.get` too, undeclared, for one that declares any service); otherwise it answers an error without reaching SoloBrand. Each call carries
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
import { PLUGIN_FREE_SERVICES, type LinkedServices, type ServiceQuota } from './registry.js';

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
    const free = service !== null && manifest.services.length > 0 && PLUGIN_FREE_SERVICES.includes(service);
    if (service !== null && !free && !manifest.services.includes(service)) return new AppError('forbidden', 'plugins.errors.service_undeclared', { params: { id, service } });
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

/** The last `services.linked` answer in this isolate: a short cache, a single call when it is stale. */
let cached: { at: number; ttl: number; value: LinkedServices | null } | null = null;

/** Tests only. */
export function forgetLinkedServices(): void {
  cached = null;
}

const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
const limit = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

function quotaOf(v: unknown): ServiceQuota | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const q = v as Record<string, unknown>;
  return { calls_per_month: limit(q['calls_per_month']), calls_used: count(q['calls_used']), credits_per_month: limit(q['credits_per_month']), credits_used: count(q['credits_used']) };
}

/** `services.linked`'s answer, read defensively: `services` a list of names, `quotas` service → quota. */
export function parseLinkedServices(value: unknown): LinkedServices {
  const v = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const services = Array.isArray(v['services']) ? v['services'].filter((s): s is string => typeof s === 'string') : [];
  const quotas: Record<string, ServiceQuota> = {};
  const raw = v['quotas'];
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    for (const [service, q] of Object.entries(raw)) {
      const quota = quotaOf(q);
      if (quota !== null) Object.defineProperty(quotas, service, { value: quota, enumerable: true });
    }
  }
  return { services, quotas };
}

/**
 * `pluginsProvider({ linkedServices: platformLinkedServices })` (P24-114): the plugins registry asks
 * SoloBrand which services are linked to the app (`services.linked`, free) to refuse turning on a
 * plugin whose services are not, and to show each service's quota. Cached a minute per isolate
 * (15 s after a failure); activation asks again. Null when it cannot be told: no platform client
 * bound, the app not linked yet, SoloBrand unreachable.
 */
export async function platformLinkedServices(container: Pick<Container, 'make' | 'has'>, fresh: boolean): Promise<LinkedServices | null> {
  const now = Date.now();
  if (!fresh && cached !== null && now - cached.at < cached.ttl) return cached.value;
  if (!container.has(platformToken)) return null;
  let value: LinkedServices | null = null;
  try {
    const r = await container.make(platformToken).services.call<unknown>('services.linked', {});
    value = r.ok ? parseLinkedServices(r.value) : null;
  } catch {
    value = null;
  }
  cached = { at: now, ttl: value === null ? 15_000 : 60_000, value };
  return value;
}
