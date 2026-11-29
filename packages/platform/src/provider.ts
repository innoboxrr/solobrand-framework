import { AppError, err, token, type Application, type Container, type Logger, type ServiceProvider, type Token } from '@solobrand/core';
import { appError, buildEventBody, buildPlatformClient, type EmitInput, type PlatformClientOptions } from './client.js';
import { flushPlatformOutbox, type FlushOutboxOptions, type FlushOutboxResult } from './flush.js';
import type { PlatformClient, SaleInput } from './index.js';
import { platformToken } from './index.js';
import type { EventOutbox } from './outbox.js';
import { readPlatformEnv } from './env.js';
import { platformMessages } from './messages.js';

export interface PlatformProviderOptions extends Omit<PlatformClientOptions, 'logger' | 'clock' | 'outbox'> {
  /**
   * The durable outbox, built from the app: e.g. `(app) => databaseOutbox(app.make(dbTokens.database))`.
   * Needs `platformMigrations` in the app's migrations and a cron calling `flushPlatformOutboxOf(app)`.
   */
  outbox?: EventOutbox | ((app: Application) => EventOutbox);
  /**
   * Where event delivery is kept alive (`waitUntil`). The client is built per container (per
   * request scope), so a getter receives the container the client was made from, e.g.
   * `(c) => c.make(httpTokens.context).execution`. When it is omitted or gives nothing, the
   * client uses the ExecutionContext bound under {@link platformExecutionToken} in that
   * container; failing that, delivery is started and left running (fine in tests).
   */
  ctx?: ExecutionContext | ((container: Container) => ExecutionContext | undefined);
  /**
   * `true`: `boot()` checks `SOLOBRAND_*` and a missing or wrong var fails the boot (the old
   * behaviour). Default `false`: the app boots without them (local dev, tests, a clone not yet
   * linked) and the client reports itself as not configured on first use (see below).
   */
  strict?: boolean;
}

/**
 * The request's ExecutionContext, for the platform client. Bind it in the request scope
 * (`ctx.container.instance(platformExecutionToken, ctx.execution)`) and every client made from
 * that scope delivers inside the request's `waitUntil`.
 */
export const platformExecutionToken: Token<ExecutionContext> = token<ExecutionContext>('platform.execution');

/** The outbox the provider was given (resolved from the app), for the cron. */
export const platformOutboxToken: Token<EventOutbox> = token<EventOutbox>('platform.outbox');

const detached: ExecutionContext = {
  waitUntil(promise: Promise<unknown>) {
    void promise.catch(() => undefined);
  },
  passThroughOnException() {},
} as unknown as ExecutionContext;

type EnvState = { readonly ok: true } | { readonly ok: false; readonly messageKey: string; readonly params: Record<string, string | number> };

function checkEnv(env: Readonly<Record<string, unknown>>): EnvState {
  try {
    readPlatformEnv(env);
    return { ok: true };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, messageKey: error.messageKey, params: { ...(error.params ?? {}) } };
    throw error;
  }
}

/**
 * The client of an app whose `SOLOBRAND_*` vars are missing or wrong. Nothing reaches
 * SoloBrand and nothing is thrown at the user: an event is kept in the outbox when there is one
 * (the cron sends it once the app is linked) or dropped with a warning; services and mail
 * answer `err(platform.env_missing | platform.env_invalid)`.
 */
function unconfiguredClient(state: Extract<EnvState, { ok: false }>, app: Application, outbox: () => EventOutbox | undefined): PlatformClient {
  const logger: Logger = app.logger;
  const problem = (): ReturnType<typeof appError> => appError('unavailable', state.messageKey, { params: state.params });
  async function emit(event: EmitInput): Promise<void> {
    const built = buildEventBody(event, app.clock, logger);
    if (built === null) return;
    const box = outbox();
    if (box) {
      try {
        await box.save({ id: built.id, type: built.type, body: built.body }, app.clock.now());
        logger.warn('platform.event_queued', { type: built.type, id: built.id, reason: 'not_configured' });
        return;
      } catch (error) {
        logger.error('platform.outbox_failed', { type: built.type, id: built.id, step: 'save', error: error instanceof Error ? error.name : 'unknown' });
      }
    }
    // Only the type and the id — never the contact or data.
    logger.warn('platform.event_dropped', { type: built.type, id: built.id, reason: 'not_configured' });
  }
  const sale =
    (type: string) =>
    async (input: SaleInput): Promise<void> => {
      const { amount_minor, currency, contact, id, occurredAt, ...rest } = input;
      await emit({ type, data: { ...rest, amount_minor, currency }, ...(contact ? { contact } : {}), ...(id !== undefined ? { id } : {}), ...(occurredAt !== undefined ? { occurredAt } : {}) });
    };
  return {
    events: { emit, sale: { paid: sale('crm.sale.paid'), refunded: sale('crm.sale.refunded'), failed: sale('crm.sale.failed') } },
    services: { call: async () => err(problem()) },
    mail: { send: async () => err(problem()) },
  };
}

/**
 * Binds `platformToken` and adds the platform messages. The client is built per container (so
 * a request scope gets its own, with that request's ExecutionContext) and lazily: the env is
 * read on first use, not at boot. A missing or wrong `SOLOBRAND_*` is logged once
 * (`platform.not_configured`) and the client degrades (events to the outbox or dropped,
 * services/mail answer an error) instead of failing the boot — unless `strict: true`.
 */
export function platformProvider(options: PlatformProviderOptions = {}): ServiceProvider {
  const { ctx, outbox, strict, ...clientOptions } = options;
  const clients = new WeakMap<Container, PlatformClient>();
  return {
    name: 'platform',
    register(app) {
      for (const locale of ['en', 'es'] as const) app.i18n.add(locale, platformMessages[locale]);
      let state: EnvState | null = null;
      const envState = (): EnvState => {
        if (state === null) {
          state = checkEnv(app.env);
          if (!state.ok) app.logger.warn('platform.not_configured', { messageKey: state.messageKey, ...state.params });
        }
        return state;
      };
      let box: EventOutbox | undefined | null = null;
      const resolveOutbox = (): EventOutbox | undefined => {
        if (box === null) box = outbox === undefined ? undefined : typeof outbox === 'function' ? outbox(app) : outbox;
        return box;
      };
      if (outbox !== undefined) app.singleton(platformOutboxToken, () => resolveOutbox() as EventOutbox);
      const executionOf = (c: Container): ExecutionContext => {
        const given = typeof ctx === 'function' ? ctx(c) : ctx;
        if (given) return given;
        if (c.has(platformExecutionToken)) return c.make(platformExecutionToken);
        return detached;
      };
      app.bind(platformToken, (c) => {
        const cached = clients.get(c);
        if (cached) return cached;
        const s = envState();
        const box = resolveOutbox();
        const client = s.ok
          ? buildPlatformClient(app.env, executionOf(c), { ...clientOptions, logger: app.logger, clock: app.clock, ...(box ? { outbox: box } : {}) })
          : unconfiguredClient(s, app, resolveOutbox);
        clients.set(c, client);
        return client;
      });
    },
    boot(app) {
      if (strict === true) readPlatformEnv(app.env);
    },
  };
}

/**
 * The cron side of the outbox, for an app built with `platformProvider({ outbox })`:
 *
 * ```ts
 * scheduled(_c, env, ctx) { ctx.waitUntil(flushPlatformOutboxOf(createApp(env))); }
 * ```
 *
 * Without an outbox bound, or without `SOLOBRAND_*` (an app not linked yet), it does nothing
 * and returns zeros, so the cron does not fail for an app that does not use the platform.
 */
export async function flushPlatformOutboxOf(
  app: Application,
  options: Omit<FlushOutboxOptions, 'outbox'> = {},
): Promise<FlushOutboxResult> {
  const none: FlushOutboxResult = { delivered: 0, retried: 0, failed: 0 };
  if (!app.has(platformOutboxToken)) return none;
  const state = checkEnv(app.env);
  if (!state.ok) {
    app.logger.warn('platform.not_configured', { messageKey: state.messageKey, ...state.params });
    return none;
  }
  return flushPlatformOutbox(app.env, { logger: app.logger, clock: app.clock, ...options, outbox: app.make(platformOutboxToken) });
}
