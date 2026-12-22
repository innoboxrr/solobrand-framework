import { err, token, type Application, type Container, type Logger, type ServiceProvider, type Token } from '@solobrand/core';
import { appError, buildEventBody, buildPlatformClient, envPart, keepOrDrop, type EmitInput, type EnvPart, type PlatformClientOptions } from './client.js';
import { expireOutbox, flushOutbox, type FlushOutboxOptions, type FlushOutboxResult } from './flush.js';
import type { PlatformClient, PlatformEvent, SaleInput } from './index.js';
import { platformToken } from './index.js';
import { cronPeek } from './cron-peek.js';
import { OUTBOX_MAX_AGE_DAYS, OUTBOX_TABLE, type EventOutbox, type ExpiredEvents } from './outbox.js';
import { readEventsEnv, readPlatformEnv, readServicesEnv } from './env.js';
import { platformMessages } from './messages.js';
import { solobrandCallOf } from './solobrand-call.js';
import { RATES_MAX_AGE_MS, isStaleRate, readExchangeRates, refreshExchangeRates, type AppCurrency, type RefreshRatesResult } from './rates.js';
import { isCurrencyCode, type Rate } from '@solobrand/core';
import type { Database } from '@solobrand/db';

export interface PlatformProviderOptions extends Omit<PlatformClientOptions, 'logger' | 'clock' | 'outbox'> {
  /**
   * The durable outbox, built from the app: e.g. `(app) => databaseOutbox(app.make(dbTokens.database))`.
   * Needs `platformMigrations` in the app's migrations and a cron calling `flushPlatformOutboxOf(app)`.
   */
  outbox?: EventOutbox | ((app: Application) => EventOutbox);
  /**
   * Days a kept event is still worth sending (default 3; null: always). An older one is not sent: its body is
   * erased, its type, id and dates stay marked `expired`, and the app's owners are told how many.
   */
  outboxMaxAgeDays?: number | null;
  /** Who is told, by e-mail (`mail.send`). Default: the addresses in `APP_MANAGERS`. */
  owners?: (app: Application) => readonly string[] | Promise<readonly string[]>;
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

/**
 * `app.events`: every event the app emits, inside the app too (its automations listen to it), linked
 * to SoloBrand or not. What a listener reads is what leaves for the CRM: checked, with its id, without
 * secrets.
 */
export const PLATFORM_EVENT_EMITTED = 'platform.event_emitted';

export interface PlatformEventEmitted {
  readonly event: PlatformEvent;
  /** Where it was emitted: the request's scope, or the app itself. */
  readonly container: Container;
  /** The request's, when there is one: what a listener leaves for later goes in its `waitUntil`. */
  readonly execution: ExecutionContext | null;
}

/** `app.events`: kept events got too old to send (`count`, `oldest`, `days`). */
export const PLATFORM_EVENTS_EXPIRED = 'platform.events_expired';

interface OutboxPolicy {
  readonly maxAgeDays: number | null;
  owners(app: Application): readonly string[] | Promise<readonly string[]>;
}
const outboxPolicyToken: Token<OutboxPolicy> = token<OutboxPolicy>('platform.outbox_policy');

const managersOf = (app: Application): readonly string[] => {
  const raw = app.env['APP_MANAGERS'];
  return typeof raw === 'string' ? [...new Set(raw.split(',').map((e) => e.trim().toLowerCase()).filter((e) => e !== ''))] : [];
};

/** Tells the owners, once per batch; it never fails the cron (the log has it either way). */
async function tellExpired(app: Application, expired: ExpiredEvents, policy: OutboxPolicy): Promise<void> {
  const about = { count: expired.count, oldest: (expired.oldest ?? '').slice(0, 10), days: policy.maxAgeDays ?? 0 };
  await app.events.emit(PLATFORM_EVENTS_EXPIRED, about);
  try {
    const params = { ...about, app: typeof app.env['APP_URL'] === 'string' ? app.env['APP_URL'].replace(/^https?:\/\/|\/+$/g, '') : 'app' };
    for (const to of await policy.owners(app)) {
      const sent = await app.make(platformToken).mail.send({ to, subject: app.i18n.t('platform.expired.subject', params), text: app.i18n.t('platform.expired.text', params) });
      if (!sent.ok) app.logger.warn('platform.expired_mail_failed', { code: sent.error.code, messageKey: sent.error.messageKey });
    }
  } catch (error) {
    app.logger.warn('platform.expired_mail_failed', { error: error instanceof Error ? error.name : 'unknown' });
  }
}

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
function unconfiguredClient(state: Problem, app: Application, outbox: () => EventOutbox | undefined, emitted: (body: string) => Promise<void>): PlatformClient {
  const logger: Logger = app.logger;
  const problem = (): ReturnType<typeof appError> => appError('unavailable', state.messageKey, { params: state.params });
  async function emit(event: EmitInput): Promise<void> {
    const built = buildEventBody(event, app.clock, logger);
    if (built === null) return;
    await keepOrDrop(built, outbox(), app.clock, logger);
    await emitted(built.body);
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
  const { ctx, outbox, strict, outboxMaxAgeDays = OUTBOX_MAX_AGE_DAYS, owners = managersOf, ...clientOptions } = options;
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
      app.instance(outboxPolicyToken, { maxAgeDays: outboxMaxAgeDays, owners });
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
        const execution = executionOf(c);
        const emitted = (body: string): Promise<void> =>
          app.events.emit<PlatformEventEmitted>(PLATFORM_EVENT_EMITTED, { event: JSON.parse(body) as PlatformEvent, container: c, execution: execution === detached ? null : execution });
        // A part that cannot be used degrades alone (inside the client); with neither, nothing reaches SoloBrand.
        const client = s.events.ok || s.services.ok
          ? buildPlatformClient(app.env, execution, { ...clientOptions, logger: app.logger, clock: app.clock, ...(box ? { outbox: box } : {}) }, { solobrandCall: () => solobrandCallOf(c), emitted })
          : unconfiguredClient(s.services as Problem, app, resolveOutbox, emitted);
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
  const none: FlushOutboxResult = { delivered: 0, retried: 0, failed: 0, expired: 0 };
  if (!app.booted) {
    // The cron's app is new: until it boots nothing is bound, the outbox neither, nor is the app's own limit
    // known. It boots only for what is due, if it can be sent, and for data kept over a day, to see if it is time.
    const now = app.clock.now().getTime();
    const linked = envPart(() => readEventsEnv(app.env)).ok;
    const old = new Date(now - 86_400_000).toISOString();
    if ((await cronPeek(app.env, `SELECT 1 AS "due" FROM "${OUTBOX_TABLE}" WHERE (? = 1 AND "failed_at" IS NULL AND "next_attempt_at" <= ?) OR ("body" <> '' AND "created_at" < ?) LIMIT 1`, [linked ? 1 : 0, now, old])) === false) return none;
    await app.boot();
  }
  if (!app.has(platformOutboxToken)) return none;
  const policy: OutboxPolicy = app.has(outboxPolicyToken) ? app.make(outboxPolicyToken) : { maxAgeDays: OUTBOX_MAX_AGE_DAYS, owners: managersOf };
  const maxAgeDays = options.maxAgeDays === undefined ? policy.maxAgeDays : options.maxAgeDays;
  // Only the events part: the outbox holds events, services are not needed to deliver them.
  const state = envPart(() => readEventsEnv(app.env));
  if (!state.ok) {
    app.logger.warn('platform.not_configured', { part: 'events', messageKey: state.messageKey, ...state.params });
    // Not linked, nothing is sent; people's data does not stay for ever either. Only the log says so: an app that
    // was never linked would tell its owners again and again.
    const { count } = await expireOutbox({ outbox: app.make(platformOutboxToken), logger: options.logger ?? app.logger, clock: options.clock ?? app.clock, maxAgeDays });
    return { ...none, expired: count };
  }
  const { result, expired } = await flushOutbox(app.env, { logger: app.logger, clock: app.clock, ...options, maxAgeDays, outbox: app.make(platformOutboxToken) });
  if (expired.count > 0) await tellExpired(app, expired, { ...policy, maxAgeDays });
  return result;
}

/** What the cron's rates job did: refreshed (or found fresh, or failed keeping the last), or nothing to do. */
export type ExchangeRatesJobResult = RefreshRatesResult | { readonly status: 'skipped'; readonly reason: 'no_currency' | 'no_display' | 'no_database' | 'not_linked' };

/**
 * The cron's exchange-rates job (P24-136): `refreshExchangeRates` for the app's base and the
 * currencies it shows, in this order: `source` (the host's `currency` part, which the composition
 * exports as `hostCurrencies`), else what `currencySourceToken` answers when bound, else
 * `fallback` (`app.json` → `currency`, read with `readAppCurrency`): app.json is only the default. Nothing to do
 * (no currency, nothing to show besides the base, no database, an app not linked to SoloBrand
 * yet) is `skipped`, never an error, so the cron never fails for an app that does not convert.
 * At most once a day it asks SoloBrand (`RATES_MAX_AGE_MS`); a failure keeps the last rates.
 * It boots the app first; pass `db` as a function (`() => app.make(dbTokens.database)`) so the
 * database is resolved after the boot, not before (where nothing is bound yet).
 */
export async function refreshExchangeRatesOf(
  app: Application,
  db: Database | null | (() => Database | null),
  fallback: AppCurrency | null,
  source: CurrencySource | null = null,
): Promise<ExchangeRatesJobResult> {
  // The cron builds a fresh app: nothing (the database, the platform client) is bound before boot.
  await app.boot();
  const currency = await appCurrencyOf(app, fallback, source);
  if (currency === null) return { status: 'skipped', reason: 'no_currency' };
  if (currency.display.length === 0) return { status: 'skipped', reason: 'no_display' };
  const database = typeof db === 'function' ? db() : db;
  if (database === null) return { status: 'skipped', reason: 'no_database' };
  const services = envPart(() => readServicesEnv(app.env));
  if (!app.has(platformToken) || !services.ok) return { status: 'skipped', reason: 'not_linked' };
  const result = await refreshExchangeRates(app.make(platformToken), database, { base: currency.base, quotes: currency.display, now: app.clock.now() });
  if (result.status === 'failed') app.logger.warn('platform.rates_failed', { messageKey: result.messageKey ?? '' });
  return result;
}

/**
 * Where the app's currencies come from when they change at runtime (a setting the owner edits in
 * the panel, not app.json): the app or a plugin binds it in `register`
 * (`app.instance(currencySourceToken, async (c) => ({ base, display }))`). It answers `null` when
 * there is nothing to convert. The cron and `currenciesView` ask it before app.json's `currency`.
 */
export type CurrencySource = (container: Container) => Promise<{ readonly base: string; readonly display: readonly string[] } | null>;
export const currencySourceToken: Token<CurrencySource> = token<CurrencySource>('platform.currency_source');

/**
 * The app's currencies, by precedence: `source` (the host's `currency` part), else the bound
 * `currencySourceToken`, else `fallback` (app.json). Checked: an invalid base is null; the display
 * list keeps valid ISO 4217 codes only, never the base nor repeats.
 */
export async function appCurrencyOf(container: Container, fallback: AppCurrency | null, source: CurrencySource | null = null): Promise<AppCurrency | null> {
  const from = source ?? (container.has(currencySourceToken) ? container.make(currencySourceToken) : null);
  const found = from !== null ? await from(container) : fallback;
  if (found === null || !isCurrencyCode(found.base)) return null;
  return { base: found.base, display: [...new Set(found.display.filter((c) => isCurrencyCode(c) && c !== found.base))] };
}

/** What a visitor's page needs to show prices in another currency: rates between the base and each display currency. */
export interface CurrenciesView {
  readonly base: string;
  readonly display: readonly string[];
  readonly rates: readonly (Rate & { readonly stale: boolean })[];
}

/**
 * The public answer about currencies (`GET /api/public/…/currencies`): the base, the currencies a
 * visitor may choose, and the stored rates between them, each marked `stale` past three days.
 * When a pair is missing or the rates are a day old it asks SoloBrand for new ones IN THE
 * BACKGROUND (`execution.waitUntil`; awaited without one): this answer goes out with what is stored,
 * and a failure keeps the last rates. Converted prices are for display only, never charged.
 */
export async function currenciesView(
  ctx: { readonly container: Container; readonly app: Application; readonly execution?: { waitUntil(promise: Promise<unknown>): void } },
  db: Database,
  fallback: AppCurrency | null,
  source: CurrencySource | null = null,
): Promise<CurrenciesView | null> {
  const currency = await appCurrencyOf(ctx.container, fallback, source);
  if (currency === null) return null;
  const { base, display } = currency;
  const now = ctx.app.clock.now();
  const all = display.length === 0 ? [] : await readExchangeRates(db);
  const shown: readonly string[] = display;
  const rates = all.filter((r) => (r.base === base && shown.includes(r.quote)) || (r.quote === base && shown.includes(r.base)));
  const old = display.some((c) => !rates.some((r) => r.base === c || r.quote === c)) || rates.some((r) => now.getTime() - Date.parse(r.asOf) > RATES_MAX_AGE_MS);
  const services = envPart(() => readServicesEnv(ctx.app.env));
  if (display.length > 0 && old && ctx.container.has(platformToken) && services.ok) {
    const refresh = refreshExchangeRates(ctx.container.make(platformToken), db, { base, quotes: display, now }).catch((error: unknown) => {
      ctx.app.logger.warn('platform.rates_failed', { error: error instanceof Error ? error.message : 'unknown' });
    });
    if (ctx.execution !== undefined) ctx.execution.waitUntil(refresh);
    else await refresh;
  }
  return { base, display, rates: rates.map((r) => ({ ...r, stale: isStaleRate(r, now) })) };
}
