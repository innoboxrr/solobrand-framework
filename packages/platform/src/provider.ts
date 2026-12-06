import { err, token, type Application, type Container, type Logger, type ServiceProvider, type Token } from '@solobrand/core';
import { appError, buildEventBody, buildPlatformClient, envPart, keepOrDrop, type EmitInput, type EnvPart, type PlatformClientOptions } from './client.js';
import { flushPlatformOutbox, type FlushOutboxOptions, type FlushOutboxResult } from './flush.js';
import type { PlatformClient, SaleInput } from './index.js';
import { platformToken } from './index.js';
import type { EventOutbox } from './outbox.js';
import { readEventsEnv, readPlatformEnv, readServicesEnv } from './env.js';
import { platformMessages } from './messages.js';
import { refreshExchangeRates, type AppCurrency, type RefreshRatesResult } from './rates.js';
import type { Database } from '@solobrand/db';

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

type Problem = Extract<EnvPart<unknown>, { ok: false }>;

/** Whether each part of the env (events, services) can be used; checked once per app. */
interface EnvState {
  readonly events: EnvPart<unknown>;
  readonly services: EnvPart<unknown>;
}

function checkEnv(env: Readonly<Record<string, unknown>>): EnvState {
  return { events: envPart(() => readEventsEnv(env)), services: envPart(() => readServicesEnv(env)) };
}

/**
 * The client of an app whose `SOLOBRAND_*` vars are missing or wrong. Nothing reaches
 * SoloBrand and nothing is thrown at the user: an event is kept in the outbox when there is one
 * (the cron sends it once the app is linked) or dropped with a warning; services and mail
 * answer `err(platform.env_missing | platform.env_invalid)`.
 */
function unconfiguredClient(state: Problem, app: Application, outbox: () => EventOutbox | undefined): PlatformClient {
  const logger: Logger = app.logger;
  const problem = (): ReturnType<typeof appError> => appError('unavailable', state.messageKey, { params: state.params });
  async function emit(event: EmitInput): Promise<void> {
    const built = buildEventBody(event, app.clock, logger);
    if (built === null) return;
    await keepOrDrop(built, outbox(), app.clock, logger);
  }
  const sale =
    (type: string) =>
    async (input: SaleInput): Promise<void> => {
      const { amount_minor, currency, contact, id, occurredAt, ...rest } = input;
      await emit({ type, data: { ...rest, amount_minor, currency }, ...(contact ? { contact } : {}), ...(id !== undefined ? { id } : {}), ...(occurredAt !== undefined ? { occurredAt } : {}) });
    };
  return {
    // Not linked to its CRM source: no optional event is on.
    events: { emit, enabled: () => false, sale: { paid: sale('crm.sale.paid'), refunded: sale('crm.sale.refunded'), failed: sale('crm.sale.failed') } },
    services: { call: async () => err(problem()), wait: async () => err(problem()) },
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
          // One warning per part that cannot be used (never the values).
          for (const part of ['events', 'services'] as const) {
            const p = state[part];
            if (!p.ok) app.logger.warn('platform.not_configured', { part, messageKey: p.messageKey, ...p.params });
          }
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
        // A part that cannot be used degrades alone (inside the client); with neither, nothing reaches SoloBrand.
        const client = s.events.ok || s.services.ok
          ? buildPlatformClient(app.env, executionOf(c), { ...clientOptions, logger: app.logger, clock: app.clock, ...(box ? { outbox: box } : {}) })
          : unconfiguredClient(s.services as Problem, app, resolveOutbox);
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
  // Only the events part: the outbox holds events, services are not needed to deliver them.
  const state = envPart(() => readEventsEnv(app.env));
  if (!state.ok) {
    app.logger.warn('platform.not_configured', { part: 'events', messageKey: state.messageKey, ...state.params });
    return none;
  }
  return flushPlatformOutbox(app.env, { logger: app.logger, clock: app.clock, ...options, outbox: app.make(platformOutboxToken) });
}

/** What the cron's rates job did: refreshed (or found fresh, or failed keeping the last), or nothing to do. */
export type ExchangeRatesJobResult = RefreshRatesResult | { readonly status: 'skipped'; readonly reason: 'no_currency' | 'no_display' | 'no_database' | 'not_linked' };

/**
 * The cron's exchange-rates job (P24-136): `refreshExchangeRates` for the app's base and the
 * currencies it shows (`app.json` → `currency`, read with `readAppCurrency`). Nothing to do
 * (no currency, nothing to show besides the base, no database, an app not linked to SoloBrand
 * yet) is `skipped`, never an error, so the cron never fails for an app that does not convert.
 * At most once a day it asks SoloBrand (`RATES_MAX_AGE_MS`); a failure keeps the last rates.
 */
export async function refreshExchangeRatesOf(app: Application, db: Database | null, currency: AppCurrency | null): Promise<ExchangeRatesJobResult> {
  if (currency === null) return { status: 'skipped', reason: 'no_currency' };
  if (currency.display.length === 0) return { status: 'skipped', reason: 'no_display' };
  if (db === null) return { status: 'skipped', reason: 'no_database' };
  const services = envPart(() => readServicesEnv(app.env));
  if (!app.has(platformToken) || !services.ok) return { status: 'skipped', reason: 'not_linked' };
  const result = await refreshExchangeRates(app.make(platformToken), db, { base: currency.base, quotes: currency.display, now: app.clock.now() });
  if (result.status === 'failed') app.logger.warn('platform.rates_failed', { messageKey: result.messageKey ?? '' });
  return result;
}
