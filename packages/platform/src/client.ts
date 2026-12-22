import { AppError, createLogger, err, ok, redactString, SECRET_KEY_PATTERN, systemClock, type AppErrorShape, type Clock, type ErrorCode, type Logger, type Result } from '@solobrand/core';
import type { MailMessage, PlatformClient, SaleInput, ServiceCallOptions, ServiceWaitOptions } from './index.js';
import { readEnabledEventTypes, readEventsEnv, readPlatformEnv, readServicesEnv, type EventsEnv, type ServicesEnv } from './env.js';
import { outboxDelayMs, type EventOutbox } from './outbox.js';
import { SIGNATURE_HEADER, signEvent } from './signature.js';
import { ulid } from './ulid.js';
import { SOLOBRAND_CALL_HEADER } from './solobrand-call.js';

// ── Options ────────────────────────────────────────────────────────────

export interface PlatformClientOptions {
  /** Default `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Default a JSON logger (`createLogger()`). */
  logger?: Logger;
  clock?: Clock;
  /** Retries after the first event delivery attempt, on 5xx / 429 / network errors. Default 3. */
  retries?: number;
  /** Backoff before retry n (1-based) is `backoffMs * 2^(n-1)`. Default 250 ms → 250, 500, 1000. */
  backoffMs?: number;
  /** How the client waits between retries (tests pass a no-op). Default `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Per-request timeout. Default 10 000 ms. For event delivery it is also capped so every
   * attempt plus the backoffs fit in `deliveryBudgetMs`.
   */
  timeoutMs?: number;
  /**
   * Worst-case time for ALL delivery attempts of one event, backoffs included. Default
   * 24 000 ms, never more than 25 000: a Worker's `waitUntil` is cut at 30 s, and work past
   * it is lost without a trace (AUD-05). Retries that would not fit are dropped.
   */
  deliveryBudgetMs?: number;
  /**
   * Durable outbox (AUD-05): the event is written here BEFORE the first attempt and removed
   * once delivered; an event SoloBrand did not take waits there for `flushPlatformOutbox()`
   * (the app's cron). Without it, an outage longer than the retries loses the event (logged).
   */
  outbox?: EventOutbox;
  /** Biggest services response read, in bytes. Default 1 MiB. */
  maxResponseBytes?: number;
}

export type EmitInput = Parameters<PlatformClient['events']['emit']>[0];

/** @deprecated `PlatformClient` has `events.sale` now; use `PlatformClient`. */
export type SoloBrandPlatformClient = PlatformClient;

// ── Rules ──────────────────────────────────────────────────────────────

/** Event types and service names: lowercase, dot-separated, no path characters (T-PL-1). */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$/;
const MAX_NAME = 100;

export function isValidName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= MAX_NAME && NAME_PATTERN.test(name);
}

/** Payment and hash keys the CRM never needs, on top of the framework's secret-key pattern. */
const PLATFORM_ONLY_SECRET = /(_hash$|^hash$|cvv|cvc|card_?number|^pan$)/i;

/**
 * Keys never forwarded in event data, at any depth (T-PL-5, SEC-015): the logger's
 * {@link SECRET_KEY_PATTERN} from `@solobrand/core` (one definition for the framework)
 * plus payment fields.
 */
export const SECRET_KEY = {
  test: (key: string): boolean => SECRET_KEY_PATTERN.test(key) || PLATFORM_ONLY_SECRET.test(key),
} as const;

const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** A JSON-safe deep copy of `data` without secret-named keys. */
export function scrubData(value: unknown, depth = 0): unknown {
  if (depth > 20) return null;
  if (Array.isArray(value)) return value.map((v) => scrubData(v, depth + 1));
  if (value !== null && typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k) || UNSAFE_KEYS.has(k) || v === undefined || typeof v === 'function') continue;
      out[k] = scrubData(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return redactString(value);
  return value;
}

const CURRENCY = /^[A-Z]{3}$/;

/** What SoloBrand accepts as `idempotency_key`: 1–191 printable characters, no spaces. */
export function isValidIdempotencyKey(key: unknown): key is string {
  return typeof key === 'string' && key.length >= 1 && key.length <= 191 && /^[!-~]+$/.test(key);
}
const RETRYABLE = (status: number): boolean => status >= 500 || status === 429;

export function appError(code: ErrorCode, messageKey: string, extra: { params?: Record<string, string | number>; errors?: Record<string, readonly string[]> } = {}): AppErrorShape {
  const e = new AppError(code, messageKey, extra);
  const shape: { -readonly [K in keyof AppErrorShape]: AppErrorShape[K] } = { code: e.code, status: e.status, messageKey: e.messageKey };
  if (e.params) shape.params = e.params;
  if (e.errors) shape.errors = e.errors;
  return shape;
}

/** `{ ok:false, reason }` from SoloBrand → our error. Unknown reasons are not echoed. */
const REASONS: Readonly<Record<string, readonly [ErrorCode, string]>> = {
  no_credits: ['unavailable', 'platform.no_credits'],
  insufficient_credits: ['unavailable', 'platform.no_credits'],
  rate_limited: ['rate_limited', 'platform.rate_limited'],
  invalid_input: ['validation_failed', 'platform.invalid_input'],
  validation_failed: ['validation_failed', 'platform.invalid_input'],
  forbidden: ['forbidden', 'platform.forbidden'],
  unauthorized: ['internal', 'platform.unauthorized'],
  not_found: ['internal', 'platform.service_not_found'],
  unavailable: ['unavailable', 'platform.unavailable'],
};

/** HTTP status from SoloBrand → our error (`platform.no_credits` for 402). */
export function errorForStatus(status: number, service: string): AppErrorShape {
  if (status === 402) return appError('unavailable', 'platform.no_credits');
  if (status === 401) return appError('internal', 'platform.unauthorized');
  if (status === 403) return appError('forbidden', 'platform.forbidden');
  if (status === 404) return appError('internal', 'platform.service_not_found', { params: { service } });
  if (status === 400 || status === 422) return appError('validation_failed', 'platform.invalid_input');
  if (status === 429) return appError('rate_limited', 'platform.rate_limited');
  if (status >= 300 && status < 400) return appError('unavailable', 'platform.bad_response');
  return appError('unavailable', 'platform.unavailable');
}

function stringArrays(value: unknown): Record<string, readonly string[]> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, readonly string[]> = {};
  for (const [k, v] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(k)) continue;
    if (!Array.isArray(v) || !v.every((s): s is string => typeof s === 'string')) return undefined;
    out[k] = v;
  }
  return out;
}

const DETAIL = /^[a-z][a-z0-9_]{0,63}$/;

function errorForReason(body: Record<string, unknown>, status: number, service: string): AppErrorShape {
  const reason = typeof body['reason'] === 'string' ? body['reason'] : undefined;
  const mapped = reason !== undefined ? REASONS[reason] : undefined;
  if (mapped) {
    const [code, key] = mapped;
    const errors = code === 'validation_failed' ? stringArrays(body['errors']) : undefined;
    // A service's `detail` (`no_social_accounts`, `direct_posting_off`…) says which case it is: only
    // a snake_case word is kept (a code, never text), so a caller can branch on it (P24-262).
    const detail = typeof body['detail'] === 'string' && DETAIL.test(body['detail']) ? body['detail'] : undefined;
    const params: Record<string, string> = { ...(key === 'platform.service_not_found' ? { service } : {}), ...(detail !== undefined ? { detail } : {}) };
    return appError(code, key, { ...(Object.keys(params).length > 0 ? { params } : {}), ...(errors ? { errors } : {}) });
  }
  if (status >= 400) return errorForStatus(status, service);
  return appError('unavailable', 'platform.service_failed');
}

/** Reads at most `max` bytes; null when bigger (T-PL-4). */
async function readCapped(response: Response, max: number): Promise<string | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_DELIVERY_BUDGET_MS = 24_000;
/** The hard ceiling: under the 30 s a Worker's `waitUntil` lives. */
export const MAX_DELIVERY_BUDGET_MS = 25_000;
const MIN_ATTEMPT_MS = 1_000;

export interface DeliveryPlan {
  /** Attempts in total (first + retries). */
  readonly attempts: number;
  /** Timeout of each attempt. */
  readonly attemptTimeoutMs: number;
  /** Wait before retry n (index n-1). */
  readonly backoffs: readonly number[];
  /** attempts * attemptTimeoutMs + the backoffs: never above the budget. */
  readonly worstCaseMs: number;
}

/**
 * How one event is delivered inside its budget: drops retries whose backoff would not leave
 * at least 1 s per attempt, then shares what is left between the attempts (each at most
 * `timeoutMs`). The worst case always fits in `min(budget, 25 s)`.
 */
export function planDelivery(options: { retries?: number | undefined; backoffMs?: number | undefined; timeoutMs?: number | undefined; deliveryBudgetMs?: number | undefined } = {}): DeliveryPlan {
  const budget = Math.min(MAX_DELIVERY_BUDGET_MS, Math.max(0, options.deliveryBudgetMs ?? DEFAULT_DELIVERY_BUDGET_MS));
  const backoffMs = Math.max(0, options.backoffMs ?? 250);
  const timeoutMs = Math.max(1, options.timeoutMs ?? 10_000);
  const backoffsFor = (n: number): number[] => Array.from({ length: n - 1 }, (_, i) => backoffMs * 2 ** i);
  const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
  let attempts = Math.max(0, Math.floor(options.retries ?? 3)) + 1;
  while (attempts > 1 && sum(backoffsFor(attempts)) + attempts * MIN_ATTEMPT_MS > budget) attempts--;
  const backoffs = backoffsFor(attempts);
  const attemptTimeoutMs = Math.max(1, Math.min(timeoutMs, Math.floor((budget - sum(backoffs)) / attempts)));
  return { attempts, attemptTimeoutMs, backoffs, worstCaseMs: attempts * attemptTimeoutMs + sum(backoffs) };
}

/** What one delivery ended in. */
export type DeliveryOutcome =
  | { readonly ok: true; readonly attempts: number }
  | { readonly ok: false; readonly attempts: number; readonly retryable: boolean; readonly reason: string };

export interface Deliverer {
  deliver(type: string, id: string, body: string, plan: DeliveryPlan): Promise<DeliveryOutcome>;
}

export function createDeliverer(config: EventsEnv, deps: { doFetch: typeof fetch; logger: Logger; clock: Clock; sleep: (ms: number) => Promise<void> }): Deliverer {
  const { doFetch, logger, clock, sleep } = deps;
  return {
    async deliver(type, id, body, plan) {
      let last: { status: number } | { error: string } = { error: 'unknown' };
      let retryable = true;
      let made = 0;
      for (let attempt = 1; attempt <= plan.attempts; attempt++) {
        if (attempt > 1) await sleep(plan.backoffs[attempt - 2] ?? 0);
        made = attempt;
        try {
          const timestamp = Math.floor(clock.now().getTime() / 1000);
          const signal = timeoutSignal(plan.attemptTimeoutMs);
          const init: RequestInit = {
            method: 'POST',
            redirect: 'manual',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': id,
              [SIGNATURE_HEADER]: await signEvent(config.eventsKey, timestamp, body),
            },
            body,
          };
          const response = await doFetch(config.eventsUrl.href, signal ? { ...init, signal } : init);
          await response.body?.cancel();
          if (response.ok) return { ok: true, attempts: made };
          last = { status: response.status };
          if (!RETRYABLE(response.status)) {
            retryable = false;
            break;
          }
        } catch (error) {
          last = { error: errorName(error) };
        }
        if (attempt < plan.attempts) logger.warn('platform.event_retry', { type, id, attempt, ...last });
      }
      const reason = 'status' in last ? `status_${last.status}` : `error_${last.error}`;
      return { ok: false, attempts: made, retryable, reason };
    },
  };
}

/** `status_503` → `{ status: 503 }`, `error_TypeError` → `{ error: 'TypeError' }` (for logs). */
export function reasonFields(reason: string): { status: number } | { error: string } {
  return reason.startsWith('status_') ? { status: Number(reason.slice(7)) } : { error: reason.replace(/^error_/, '') };
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
}

// ── The client ─────────────────────────────────────────────────────────

/**
 * Checks an event and serializes its signed body (`{ id, type, occurredAt, data, contact? }`,
 * secrets scrubbed). `null` (logged as `platform.event_invalid`) when it cannot be sent.
 */
export function buildEventBody(event: EmitInput, clock: Clock, logger: Logger): { type: string; id: string; body: string } | null {
  const type: unknown = event.type;
  if (!isValidName(type)) {
    logger.error('platform.event_invalid', { reason: 'type' });
    return null;
  }
  const id = event.id ?? ulid(clock.now().getTime());
  const occurredAt = event.occurredAt ?? clock.now().toISOString();
  if (typeof id !== 'string' || id === '' || id.length > 128 || Number.isNaN(Date.parse(occurredAt))) {
    logger.error('platform.event_invalid', { type, reason: typeof id !== 'string' || id === '' || id.length > 128 ? 'id' : 'occurredAt' });
    return null;
  }
  try {
    const envelope: Record<string, unknown> = { id, type, occurredAt: new Date(occurredAt).toISOString(), data: scrubData(event.data ?? {}) };
    if (event.contact) envelope['contact'] = scrubData(event.contact);
    return { type, id, body: JSON.stringify(envelope) };
  } catch (error) {
    logger.error('platform.event_invalid', { type, id, reason: 'data', error: errorName(error) });
    return null;
  }
}

/** One part of the platform env (events, services): read, or why it cannot be. */
export type EnvPart<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly messageKey: string; readonly params: Record<string, string | number> };

export function envPart<T>(read: () => T): EnvPart<T> {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, messageKey: error.messageKey, params: { ...(error.params ?? {}) } };
    throw error;
  }
}

/**
 * An event that cannot be delivered now (the events part of the env is missing or wrong): kept in
 * the outbox when there is one (the cron sends it once the app is linked) or dropped with a warning.
 * Only the type and the id are logged, never the contact or data.
 */
export async function keepOrDrop(built: { type: string; id: string; body: string }, outbox: EventOutbox | undefined, clock: Clock, logger: Logger): Promise<void> {
  if (outbox) {
    try {
      await outbox.save({ id: built.id, type: built.type, body: built.body }, clock.now());
      logger.warn('platform.event_queued', { type: built.type, id: built.id, reason: 'not_configured' });
      return;
    } catch (error) {
      logger.error('platform.outbox_failed', { type: built.type, id: built.id, step: 'save', error: errorName(error) });
    }
  }
  logger.warn('platform.event_dropped', { type: built.type, id: built.id, reason: 'not_configured' });
}

/**
 * Builds the client. The two parts of the env are independent: events need only
 * SOLOBRAND_EVENTS_URL + SOLOBRAND_EVENTS_KEY, services and mail only SOLOBRAND_SERVICES_URL +
 * SOLOBRAND_APP_TOKEN. A part that is missing or wrong degrades alone: events go to the outbox
 * (or are dropped with a warning), services and mail answer `err(platform.env_missing |
 * platform.env_invalid)`. With neither part usable it throws (`readPlatformEnv`'s error).
 *
 * `refuseInvalid` (what `createPlatformClient` asks for): a part that is SET but wrong (an
 * http URL, credentials or a query in it, a short key) throws at once (T-PL-2), so a token or a
 * signed event is never one typo away from the wrong host. Only a part missing entirely degrades.
 */
export function buildPlatformClient(
  env: Readonly<Record<string, unknown>>,
  ctx: ExecutionContext,
  options: PlatformClientOptions = {},
  build: { readonly refuseInvalid?: boolean; readonly solobrandCall?: () => string | undefined; readonly emitted?: (body: string) => Promise<void> } = {},
): PlatformClient {
  const eventsEnv: EnvPart<EventsEnv> = envPart(() => readEventsEnv(env));
  const servicesEnv: EnvPart<ServicesEnv> = envPart(() => readServicesEnv(env));
  if (!eventsEnv.ok && !servicesEnv.ok) readPlatformEnv(env); // throws, naming everything missing
  if (build.refuseInvalid === true) {
    if (!eventsEnv.ok && eventsEnv.messageKey === 'platform.env_invalid') readEventsEnv(env); // throws
    if (!servicesEnv.ok && servicesEnv.messageKey === 'platform.env_invalid') readServicesEnv(env); // throws
  }
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const logger = options.logger ?? createLogger();
  const clock = options.clock ?? systemClock;
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxResponseBytes = options.maxResponseBytes ?? 1024 * 1024;

  const withTimeout = (init: RequestInit): RequestInit => {
    const signal = timeoutSignal(timeoutMs);
    return signal ? { ...init, signal } : init;
  };

  // ── events ──
  const plan = planDelivery({ retries: options.retries, backoffMs: options.backoffMs, timeoutMs, deliveryBudgetMs: options.deliveryBudgetMs });
  const deliverer = eventsEnv.ok ? createDeliverer(eventsEnv.value, { doFetch, logger, clock, sleep }) : null;
  const outbox = options.outbox;

  async function deliver(type: string, id: string, body: string): Promise<void> {
    let kept = false;
    if (outbox) {
      try {
        await outbox.save({ id, type, body }, clock.now());
        kept = true;
      } catch (error) {
        // The outbox is down too: still try to deliver now.
        logger.error('platform.outbox_failed', { type, id, step: 'save', error: errorName(error) });
      }
    }
    if (deliverer === null) return keepOrDrop({ type, id, body }, outbox, clock, logger);
    const outcome = await deliverer.deliver(type, id, body, plan);
    if (kept && outbox) {
      try {
        if (outcome.ok) await outbox.delivered(id);
        else if (outcome.retryable) await outbox.retryLater(id, outcome.attempts, new Date(clock.now().getTime() + outboxDelayMs(1)), outcome.reason);
        else await outbox.failed(id, outcome.attempts, clock.now(), outcome.reason);
      } catch (error) {
        logger.error('platform.outbox_failed', { type, id, step: 'update', error: errorName(error) });
      }
    }
    if (outcome.ok) return;
    // Only the type, the id and why — never the contact or data (personal data).
    const why = reasonFields(outcome.reason);
    if (kept && outcome.retryable) logger.warn('platform.event_queued', { type, id, attempts: outcome.attempts, ...why });
    else logger.error('platform.event_failed', { type, id, attempts: outcome.attempts, ...why });
  }

  async function emit(event: EmitInput): Promise<void> {
    const built = buildEventBody(event, clock, logger);
    if (built === null) return;
    const { type, id, body } = built;
    const job = (deliverer === null ? keepOrDrop(built, outbox, clock, logger) : deliver(type, id, body)).catch((error: unknown) => {
      logger.error('platform.event_failed', { type, id, error: errorName(error) });
    });
    ctx.waitUntil(job);
    await build.emitted?.(body);
  }

  function saleEmitter(type: string): (sale: SaleInput) => Promise<void> {
    return async (sale) => {
      const { amount_minor, currency, contact, id, occurredAt, ...rest } = sale;
      if (typeof amount_minor !== 'number' || !Number.isSafeInteger(amount_minor) || amount_minor < 0) {
        logger.error('platform.event_invalid', { type, reason: 'amount_minor' });
        return;
      }
      const code = typeof currency === 'string' ? currency.toUpperCase() : '';
      if (!CURRENCY.test(code)) {
        logger.error('platform.event_invalid', { type, reason: 'currency' });
        return;
      }
      await emit({
        type,
        data: { ...rest, amount_minor, currency: code },
        ...(contact ? { contact } : {}),
        ...(id !== undefined ? { id } : {}),
        ...(occurredAt !== undefined ? { occurredAt } : {}),
      });
    };
  }

  // ── services ──
  const servicesBase = servicesEnv.ok ? servicesEnv.value.servicesUrl.href.replace(/\/+$/, '') : '';

  async function call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>, options: ServiceCallOptions = {}): Promise<Result<O>> {
    if (options.idempotencyKey !== undefined && !isValidIdempotencyKey(options.idempotencyKey)) {
      return err(appError('validation_failed', 'platform.idempotency_invalid'));
    }
    if (options.caller !== undefined && !/^[a-z0-9][a-z0-9:._-]{0,139}$/.test(options.caller)) {
      return err(appError('validation_failed', 'platform.caller_invalid'));
    }
    if (!isValidName(service)) {
      logger.error('platform.service_invalid', {});
      return err(appError('internal', 'platform.service_invalid', { params: { service: String(service).slice(0, 40) } }));
    }
    if (!servicesEnv.ok) {
      logger.warn('platform.not_configured', { part: 'services', messageKey: servicesEnv.messageKey, ...servicesEnv.params });
      return err(appError('unavailable', servicesEnv.messageKey, { params: servicesEnv.params }));
    }
    const appToken = servicesEnv.value.appToken;
    const url = `${servicesBase}/${service}`;
    let response: Response;
    try {
      response = await doFetch(
        url,
        withTimeout({
          method: 'POST',
          redirect: 'manual',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${appToken}`,
            ...(options.caller !== undefined ? { 'X-SoloBrand-Caller': options.caller } : {}),
            // Door A's signed call, read at call time (also inside waitUntil): never an option of the caller.
            ...((): Record<string, string> => {
              const signed = build.solobrandCall?.();
              return signed !== undefined ? { [SOLOBRAND_CALL_HEADER]: signed } : {};
            })(),
          },
          // The key travels in the INPUT (a reserved field SoloBrand reads before validating).
          body: JSON.stringify(options.idempotencyKey !== undefined ? { ...(input ?? {}), idempotency_key: options.idempotencyKey } : (input ?? {})),
        }),
      );
    } catch (error) {
      logger.error('platform.service_failed', { service, error: errorName(error) });
      return err(appError('unavailable', 'platform.unavailable'));
    }
    const fail = (error: AppErrorShape, why: Record<string, unknown> = {}): Result<O> => {
      logger.warn('platform.service_failed', { service, status: response.status, code: error.code, messageKey: error.messageKey, ...why });
      return err(error);
    };
    // Redirects are never followed: the token must not reach another host (T-PL-2).
    if ((response.type as string) === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel();
      return fail(appError('unavailable', 'platform.bad_response'), { reason: 'redirect' });
    }
    const text = await readCapped(response, maxResponseBytes).catch(() => null);
    if (text === null) return fail(appError('unavailable', 'platform.bad_response'), { reason: 'too_large' });
    let body: unknown;
    try {
      body = text === '' ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
      if (response.ok) return fail(appError('unavailable', 'platform.bad_response'), { reason: 'not_json' });
    }
    const record = body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
    if (!response.ok) {
      if (response.status === 402) return fail(errorForStatus(402, service));
      return fail(record && record['ok'] === false ? errorForReason(record, response.status, service) : errorForStatus(response.status, service));
    }
    if (record && record['ok'] === false) return fail(errorForReason(record, response.status, service));
    if (record && record['ok'] === true) return ok(('value' in record ? record['value'] : record['data']) as O);
    return ok(body as O);
  }

  /** Polls `operations.get` until the operation leaves `pending` or the time runs out (P24-76). */
  async function wait<O = unknown>(operationId: string, options: ServiceWaitOptions = {}): Promise<Result<O>> {
    if (!/^[1-9][0-9]{0,18}$/.test(String(operationId))) {
      return err(appError('validation_failed', 'platform.invalid_input'));
    }
    const timeout = Math.max(0, options.timeoutMs ?? 20_000);
    const interval = Math.max(250, options.intervalMs ?? 1_000);
    const started = clock.now().getTime();
    for (;;) {
      const r = await call<Record<string, unknown>>('operations.get', { operation_id: Number(operationId) });
      if (!r.ok) return r;
      const value = r.value ?? {};
      const status = value['status'];
      if (status === 'succeeded') return ok(value as O);
      if (status === 'failed') {
        logger.warn('platform.operation_failed', { operation_id: operationId, reason: typeof value['reason'] === 'string' ? value['reason'] : 'unknown' });
        // The failed operation's `detail` (`no_social_accounts`…) still says which case it was.
        return err(errorForReason({ reason: value['reason'], detail: value['detail'] }, 200, 'operations.get'));
      }
      if (clock.now().getTime() - started + interval > timeout) {
        return err(appError('unavailable', 'platform.pending', { params: { operation_id: String(operationId) } }));
      }
      await sleep(interval);
    }
  }

  // ── mail ──
  async function send(message: MailMessage): Promise<Result<void>> {
    const lineBreak = /[\r\n]/;
    if (
      typeof message?.to !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to) ||
      message.to.length > 320 ||
      // One recipient only: `victim@x.com,attacker@y.com` (or `;`) would be a list to a mail API (AUD-10).
      /[,;]/.test(message.to) ||
      typeof message.subject !== 'string' ||
      lineBreak.test(message.subject) ||
      typeof message.text !== 'string' ||
      (message.html !== undefined && typeof message.html !== 'string') ||
      (message.purpose !== undefined && message.purpose !== 'access')
    ) {
      return err(appError('validation_failed', 'platform.mail_invalid'));
    }
    const input: Record<string, unknown> = { to: message.to, subject: message.subject, text: message.text };
    if (message.html !== undefined) input['html'] = message.html;
    if (message.purpose === 'access') input['purpose'] = 'access';
    const result = await call('mail.send', input);
    return result.ok ? ok(undefined) : result;
  }

  const enabledTypes = readEnabledEventTypes(env);
  return {
    events: {
      emit,
      enabled: (type: string): boolean => enabledTypes.has(type),
      sale: { paid: saleEmitter('crm.sale.paid'), refunded: saleEmitter('crm.sale.refunded'), failed: saleEmitter('crm.sale.failed') },
    },
    services: { call, wait },
    mail: { send },
  };
}
