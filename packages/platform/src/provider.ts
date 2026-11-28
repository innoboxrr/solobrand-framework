import type { Application, ServiceProvider } from '@solobrand/core';
import { buildPlatformClient, type PlatformClientOptions } from './client.js';
import type { EventOutbox } from './outbox.js';
import { readPlatformEnv } from './env.js';
import { platformToken } from './index.js';
import { platformMessages } from './messages.js';

export interface PlatformProviderOptions extends Omit<PlatformClientOptions, 'logger' | 'clock' | 'outbox'> {
  /**
   * The durable outbox, built from the app: e.g. `(app) => databaseOutbox(app.make(dbTokens.database))`.
   * Needs `platformMigrations` in the app's migrations and a cron calling `flushPlatformOutbox()`.
   */
  outbox?: EventOutbox | ((app: Application) => EventOutbox);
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
  const { ctx, outbox, ...clientOptions } = options;
  const resolveCtx = (): ExecutionContext => (typeof ctx === 'function' ? ctx() : ctx) ?? detached;
  return {
    name: 'platform',
    register(app) {
      for (const locale of ['en', 'es'] as const) app.i18n.add(locale, platformMessages[locale]);
      app.singleton(platformToken, () =>
        buildPlatformClient(app.env, resolveCtx(), {
          ...clientOptions,
          logger: app.logger,
          clock: app.clock,
          ...(outbox ? { outbox: typeof outbox === 'function' ? outbox(app) : outbox } : {}),
        }),
      );
    },
    boot(app) {
      readPlatformEnv(app.env);
    },
  };
}
