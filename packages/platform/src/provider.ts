import type { ServiceProvider } from '@solobrand/core';
import { buildPlatformClient, type PlatformClientOptions } from './client.js';
import { readPlatformEnv } from './env.js';
import { platformToken } from './index.js';
import { platformMessages } from './messages.js';

export interface PlatformProviderOptions extends Omit<PlatformClientOptions, 'logger' | 'clock'> {
  /**
   * The Worker's ExecutionContext (or a getter, for apps built once per isolate) so event
   * delivery runs in `waitUntil`. Without it, delivery is started and left running (fine in
   * tests; in production pass it, or the Worker may stop before the event leaves).
   */
  ctx?: ExecutionContext | (() => ExecutionContext | undefined);
}

const detached: ExecutionContext = {
  waitUntil(promise: Promise<unknown>) {
    void promise.catch(() => undefined);
  },
  passThroughOnException() {},
} as unknown as ExecutionContext;

/**
 * Binds `platformToken` (one client per container) and adds the platform messages.
 * `boot()` checks the env, so a missing `SOLOBRAND_*` fails the boot naming it.
 */
export function platformProvider(options: PlatformProviderOptions = {}): ServiceProvider {
  const { ctx, ...clientOptions } = options;
  const resolveCtx = (): ExecutionContext => (typeof ctx === 'function' ? ctx() : ctx) ?? detached;
  return {
    name: 'platform',
    register(app) {
      for (const locale of ['en', 'es'] as const) app.i18n.add(locale, platformMessages[locale]);
      app.singleton(platformToken, () =>
        buildPlatformClient(app.env, resolveCtx(), { ...clientOptions, logger: app.logger, clock: app.clock }),
      );
    },
    boot(app) {
      readPlatformEnv(app.env);
    },
  };
}
