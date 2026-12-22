/**
 * @solobrand/platform — public contracts (FROZEN by F0) + stubs. Implemented by F8 (P24-63).
 *
 * The bridge to SoloBrand. An app never holds a provider key: mail, AI,
 * images and measurement are asked of SoloBrand with the app's own token
 * (secret `SOLOBRAND_APP_TOKEN`), and SoloBrand charges credits.
 * An app IS an event source of the CRM: `events.emit()` posts signed events.
 */
import { token, type Result, type Token } from '@solobrand/core';
import { buildPlatformClient, type PlatformClientOptions } from './client.js';

export interface PlatformEvent {
  /** Declared in the app's event source, e.g. 'reserva.creada', 'crm.sale.paid'. */
  readonly type: string;
  /** Idempotency: the same id twice is counted once. */
  readonly id: string;
  readonly occurredAt: string;
  readonly contact?: { readonly email?: string; readonly phone?: string; readonly name?: string };
  readonly data: Readonly<Record<string, unknown>>;
}

/** `events.sale.*` input: money in minor units (cents, an integer ≥ 0) and an ISO 4217 code. */
export interface SaleInput {
  readonly amount_minor: number;
  readonly currency: string;
  readonly contact?: PlatformEvent['contact'];
  readonly id?: string;
  readonly occurredAt?: string;
  /** Anything else goes into the event's `data`. */
  readonly [field: string]: unknown;
}

/** CRM sale events. Same delivery rules as `emit()`: never thrown at the user. */
export interface SaleEvents {
  /** `crm.sale.paid` */
  paid(sale: SaleInput): Promise<void>;
  /** `crm.sale.refunded` */
  refunded(sale: SaleInput): Promise<void>;
  /** `crm.sale.failed` */
  failed(sale: SaleInput): Promise<void>;
}

export interface ServiceCallOptions {
  /** 1–191 chars. The same key twice is the same operation on SoloBrand (never charged twice). */
  readonly idempotencyKey?: string;
  /**
   * Who in the app makes the call, sent as `X-SoloBrand-Caller` so SoloBrand can attribute the
   * spend (`plugin:<id>` from `pluginServices`). Lower-case letters, digits and `:._-`, ≤ 140.
   * Informative only: the app's token is still what SoloBrand authorizes and charges.
   */
  readonly caller?: string;
}

/** The header SoloBrand reads to attribute a service call inside an app (P24-113). */
export const CALLER_HEADER = 'X-SoloBrand-Caller';

export interface ServiceWaitOptions {
  /** How long to keep polling. Default 20 000 ms (fits a Worker request). */
  readonly timeoutMs?: number;
  /** Between polls. Default 1 000 ms, never under 250. */
  readonly intervalMs?: number;
}

export interface PlatformClient {
  readonly events: {
    /** Fire-and-keep: queued with waitUntil, retried; a failure is logged, never thrown at the user. */
    emit(event: Omit<PlatformEvent, 'id' | 'occurredAt'> & Partial<Pick<PlatformEvent, 'id' | 'occurredAt'>>): Promise<void>;
    /**
     * Whether the app's CRM source accepts this type (`SOLOBRAND_EVENTS_TYPES`). An OPTIONAL event —
     * `user.registered`, off by default and switched on per app in SoloBrand — is emitted only when
     * this is true: off, nothing about the app's users leaves the app.
     */
    enabled(type: string): boolean;
    /** `crm.sale.*` helpers (accepted change, CONTRACT-CHANGES.md 2nd round, 2026-11-28). */
    readonly sale: SaleEvents;
  };
  readonly services: {
    /**
     * Calls a SoloBrand service. With `idempotencyKey` the same key twice is ONE operation on
     * SoloBrand (one hold, one charge): a call cut by the 10 s timeout can be repeated safely, or
     * its result read with `wait()`. A slow service answers `{ status: 'pending', operation_id }`.
     */
    call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>, options?: ServiceCallOptions): Promise<Result<O>>;
    /**
     * Waits for an operation (`operation_id` from a `pending` answer) by polling `operations.get`,
     * which is free. Resolves with its value once it succeeded, its error once it failed, or
     * `platform.pending` (with `{operation_id}`) when `timeoutMs` passes first — call again later.
     */
    wait<O = unknown>(operationId: string, options?: ServiceWaitOptions): Promise<Result<O>>;
  };
  readonly mail: {
    /** `purpose: 'access'` only for mail that lets a person into their account: SoloBrand counts it apart. */
    send(message: MailMessage): Promise<Result<void>>;
  };
}

/**
 * One message for `mail.send`: one recipient. `purpose: 'access'` only for mail that lets a person into
 * their account (verification, reset, a sign-in link, an invitation): SoloBrand counts it apart from the
 * app's daily quota (P26-22-F2). The same shape as @solobrand/auth's `MailMessage`.
 */
export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly purpose?: 'access';
}

export const platformToken: Token<PlatformClient> = token<PlatformClient>('platform');

/**
 * The client for this request. Throws at once with `platform.env_invalid` when a `SOLOBRAND_*`
 * var is set but wrong, and with `platform.env_missing` when neither part is set. A part missing
 * entirely degrades alone: events (EVENTS_URL + EVENTS_KEY) without the services vars still go
 * out, and services then answer `platform.env_missing`. `options` is an F8 addition (fetch, logger, retries…).
 */
export function createPlatformClient(
  env: Readonly<Record<string, unknown>>,
  ctx: ExecutionContext,
  options?: PlatformClientOptions,
): PlatformClient {
  return buildPlatformClient(env, ctx, options, { refuseInvalid: true });
}

export {
  DEFAULT_DELIVERY_BUDGET_MS,
  MAX_DELIVERY_BUDGET_MS,
  NAME_PATTERN,
  SECRET_KEY,
  errorForStatus,
  isValidName,
  planDelivery,
  scrubData,
  type DeliveryOutcome,
  type DeliveryPlan,
  type EmitInput,
  type PlatformClientOptions,
  type SoloBrandPlatformClient,
} from './client.js';
export { flushPlatformOutbox, type FlushOutboxOptions, type FlushOutboxResult } from './flush.js';
export {
  MAX_OUTBOX_ATTEMPTS,
  OUTBOX_EXPIRED,
  OUTBOX_MAX_AGE_DAYS,
  OUTBOX_TABLE,
  createPlatformOutboxTable,
  databaseOutbox,
  outboxDelayMs,
  platformMigrations,
  type EventOutbox,
  type ExpiredEvents,
  type OutboxEvent,
} from './outbox.js';
export {
  EVENTS_ENV_KEYS,
  EVENTS_TYPES_KEY,
  MIN_EVENTS_KEY_LENGTH,
  PLATFORM_ENV_KEYS,
  SERVICES_ENV_KEYS,
  readEnabledEventTypes,
  readEventsEnv,
  readPlatformEnv,
  readServicesEnv,
  type EventsEnv,
  type PlatformEnv,
  type PlatformEnvKey,
  type ServicesEnv,
} from './env.js';
export { cronPeek } from './cron-peek.js';
export { platformMailer } from './mailer.js';
export { platformMessages } from './messages.js';
export { PLATFORM_EVENT_EMITTED, PLATFORM_EVENTS_EXPIRED, appCurrencyOf, currenciesView, currencySourceToken, flushPlatformOutboxOf, refreshExchangeRatesOf, platformExecutionToken, platformOutboxToken, platformProvider, type CurrenciesView, type CurrencySource, type ExchangeRatesJobResult, type PlatformEventEmitted, type PlatformProviderOptions } from './provider.js';
export { saleEvents } from './sale.js';
export {
  SIGNATURE_HEADER,
  SIGNATURE_TOLERANCE_SECONDS,
  SIGNATURE_VERSION,
  parseSignatureHeader,
  signEvent,
  verifyEventSignature,
} from './signature.js';
export { claimSignedCall, OWNER_ACCESS_KEY_ENV } from './signed-call.js';
export { markSolobrandCall, SOLOBRAND_CALL_HEADER } from './solobrand-call.js';
export { ULID_PATTERN, ulid } from './ulid.js';
export {
  RATES_MAX_AGE_MS,
  RATES_SERVICE,
  RATES_STALE_MS,
  RATES_TABLE,
  createExchangeRatesTable,
  isStaleRate,
  readExchangeRates,
  readAppCurrency,
  readRatesAnswer,
  refreshExchangeRates,
  type AppCurrency,
  type RatesAnswer,
  type RefreshRatesOptions,
  type RefreshRatesResult,
} from './rates.js';
export {
  SOCIAL_COMPOSE_SERVICE,
  SOCIAL_LIMITS,
  SOCIAL_PLACEMENTS,
  SOCIAL_PLATFORMS,
  SOCIAL_POST_SERVICE,
  SOCIAL_POST_STATUSES,
  checkSocialCompose,
  checkSocialPost,
  readSocialComposed,
  readSocialFormats,
  readSocialAutoReply,
  readSocialComments,
  readSocialListed,
  readSocialPosts,
  readSocialSeries,
  readSocialTargets,
  socialService,
  type SocialComposeInput,
  type SocialComposed,
  type SocialFormat,
  type SocialPlacement,
  type SocialPlacementFormat,
  type SocialPlatform,
  type SocialPostInput,
  type SocialAutoReply,
  type SocialAutoReplyAccount,
  type SocialAutoReplyConfig,
  type SocialComment,
  type SocialCommentReply,
  type SocialCommentsInput,
  type SocialListInput,
  type SocialListedPost,
  type SocialPostMetrics,
  type SocialPostResult,
  type SocialPublication,
  type SocialRepeat,
  type SocialSeries,
  type SocialRemoved,
  type SocialPostStatus,
  type SocialService,
  type SocialTarget,
} from './social.js';
