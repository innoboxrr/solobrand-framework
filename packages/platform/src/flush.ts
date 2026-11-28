import { createLogger, systemClock } from '@solobrand/core';
import { createDeliverer, planDelivery, reasonFields, type PlatformClientOptions } from './client.js';
import { readPlatformEnv } from './env.js';
import { MAX_OUTBOX_ATTEMPTS, outboxDelayMs, type EventOutbox } from './outbox.js';

export interface FlushOutboxOptions extends Omit<PlatformClientOptions, 'outbox' | 'retries' | 'backoffMs' | 'deliveryBudgetMs'> {
  readonly outbox: EventOutbox;
  /** Events tried per run (oldest due first). Default 50. */
  readonly limit?: number;
}

export interface FlushOutboxResult {
  /** Taken by SoloBrand and removed from the outbox. */
  readonly delivered: number;
  /** Still not taken: scheduled again (1 min · 2^n, at most 1 h). */
  readonly retried: number;
  /** Never will be (a 4xx, or MAX_OUTBOX_ATTEMPTS): kept with `failed_at`, logged. */
  readonly failed: number;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
  const config = readPlatformEnv(env);
  const logger = options.logger ?? createLogger();
  const clock = options.clock ?? systemClock;
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const deliverer = createDeliverer(config, { doFetch, logger, clock, sleep: options.sleep ?? defaultSleep });
  const plan = planDelivery({ retries: 0, timeoutMs: options.timeoutMs });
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
  return { delivered, retried, failed };
}
