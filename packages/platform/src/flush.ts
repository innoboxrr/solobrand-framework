import { createLogger, systemClock, type Clock, type Logger } from '@solobrand/core';
import { createDeliverer, planDelivery, reasonFields, type PlatformClientOptions } from './client.js';
import { readEventsEnv } from './env.js';
import { MAX_OUTBOX_ATTEMPTS, OUTBOX_MAX_AGE_DAYS, outboxDelayMs, type EventOutbox, type ExpiredEvents } from './outbox.js';

export interface FlushOutboxOptions extends Omit<PlatformClientOptions, 'outbox' | 'retries' | 'backoffMs' | 'deliveryBudgetMs'> {
  readonly outbox: EventOutbox;
  /** Events tried per run (oldest due first). Default 50. */
  readonly limit?: number;
  /** Events kept longer than this are not sent any more (their body is erased; type, id and dates stay). Default 3; null: no limit. */
  readonly maxAgeDays?: number | null;
}

export interface FlushOutboxResult {
  /** Taken by SoloBrand and removed from the outbox. */
  readonly delivered: number;
  /** Still not taken: scheduled again (1 min · 2^n, at most 1 h). */
  readonly retried: number;
  /** Never will be (a 4xx, or MAX_OUTBOX_ATTEMPTS): kept with `failed_at`, logged. */
  readonly failed: number;
  /** Too old to send now: without their body, with `failed_at` and `expired`, logged. */
  readonly expired: number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Erases what the outbox kept too long: an app does it linked to SoloBrand or not. */
export async function expireOutbox(options: { readonly outbox: EventOutbox; readonly logger: Logger; readonly clock: Clock; readonly maxAgeDays?: number | null | undefined }): Promise<ExpiredEvents> {
  const days = options.maxAgeDays === undefined ? OUTBOX_MAX_AGE_DAYS : options.maxAgeDays;
  const none: ExpiredEvents = { count: 0, oldest: null };
  if (days === null) return none;
  if (!Number.isFinite(days) || days <= 0) throw new Error('@solobrand/platform: maxAgeDays is a number of days above 0, or null');
  const now = options.clock.now();
  const expired = (await options.outbox.expire?.(new Date(now.getTime() - days * 86_400_000), now)) ?? none;
  if (expired.count > 0) options.logger.warn('platform.events_expired', { count: expired.count, oldest: expired.oldest, days });
  return expired;
}

/**
 * Retries the events the outbox holds (AUD-05). Call it from the Worker's cron handler:
 *
 * ```ts
 * async scheduled(_controller, env, ctx) {
 *   ctx.waitUntil(flushPlatformOutbox(env, { outbox: databaseOutbox(database) }));
 * }
 * ```
 *
 * One attempt per event per run, in order; the same event id (= `Idempotency-Key`) every
 * time, so a run that overlaps another, or a late `waitUntil`, is still counted once.
 * Never throws for a delivery problem; a broken outbox (D1 down) does throw, so the cron run
 * shows as failed.
 */
export async function flushPlatformOutbox(env: Readonly<Record<string, unknown>>, options: FlushOutboxOptions): Promise<FlushOutboxResult> {
  return (await flushOutbox(env, options)).result;
}

/** The same, with what the notice to the app's owner says of the ones that expired. */
export async function flushOutbox(env: Readonly<Record<string, unknown>>, options: FlushOutboxOptions): Promise<{ readonly result: FlushOutboxResult; readonly expired: ExpiredEvents }> {
  const config = readEventsEnv(env);
  const logger = options.logger ?? createLogger();
  const clock = options.clock ?? systemClock;
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const deliverer = createDeliverer(config, { doFetch, logger, clock, sleep: options.sleep ?? defaultSleep });
  const plan = planDelivery({ retries: 0, timeoutMs: options.timeoutMs });
  // First what is too old, so that it does not go out with the rest.
  const expired = await expireOutbox({ outbox: options.outbox, logger, clock, maxAgeDays: options.maxAgeDays });
  const due = await options.outbox.due(clock.now(), options.limit ?? 50);
  let delivered = 0;
  let retried = 0;
  let failed = 0;
  for (const event of due) {
    const outcome = await deliverer.deliver(event.type, event.id, event.body, plan);
    const attempts = event.attempts + outcome.attempts;
    if (outcome.ok) {
      await options.outbox.delivered(event.id);
      delivered++;
      continue;
    }
    const why = reasonFields(outcome.reason);
    if (outcome.retryable && attempts < MAX_OUTBOX_ATTEMPTS) {
      await options.outbox.retryLater(event.id, attempts, new Date(clock.now().getTime() + outboxDelayMs(attempts)), outcome.reason);
      logger.warn('platform.event_retry', { type: event.type, id: event.id, attempt: attempts, ...why });
      retried++;
    } else {
      await options.outbox.failed(event.id, attempts, clock.now(), outcome.reason);
      // Only the type, the id and why — never the contact or data.
      logger.error('platform.event_failed', { type: event.type, id: event.id, attempts, ...why });
      failed++;
    }
  }
  return { result: { delivered, retried, failed, expired: expired.count }, expired };
}
