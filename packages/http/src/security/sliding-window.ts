import { AppError } from '@solobrand/core';
import type { Middleware, RateLimit } from '../contracts.js';
import {
  limiterMiddleware,
  validateLimits,
  windowStart,
  type D1Like,
  type LimitVerdict,
  type RateLimitOptions,
} from './rate-limit.js';

/** The counters a sliding window needs: this window and the one before it. */
export interface SlidingWindowHit {
  /** Hits in the current window, this one included. */
  readonly count: number;
  /** Hits in the window right before it (0 if that window had none or is older). */
  readonly previous: number;
  /** Start of the current window, epoch ms. */
  readonly windowStart: number;
}

/** Sliding-window counter. `hit` must count and read atomically. */
export interface SlidingRateLimitStore {
  hit(key: string, windowSeconds: number, nowMs: number): Promise<SlidingWindowHit>;
}

/** In-memory store, for tests and local dev. Not shared between isolates. */
export class MemorySlidingRateLimitStore implements SlidingRateLimitStore {
  private readonly buckets = new Map<string, { start: number; count: number; previous: number; size: number }>();
  private lastPrune = Number.NEGATIVE_INFINITY;

  /** Bounded like `MemoryRateLimitStore` (AUD-38). */
  constructor(private readonly maxKeys = 10_000) {}

  async hit(key: string, windowSeconds: number, nowMs: number): Promise<SlidingWindowHit> {
    const size = windowSeconds * 1000;
    const start = windowStart(nowMs, windowSeconds);
    const b = this.buckets.get(key);
    let next: { start: number; count: number; previous: number; size: number };
    if (b && start <= b.start) next = { start: b.start, count: b.count + 1, previous: b.previous, size };
    else if (b && start === b.start + size) next = { start, count: 1, previous: b.count, size };
    else next = { start, count: 1, previous: 0, size };
    this.buckets.set(key, next);
    if (this.buckets.size > this.maxKeys && nowMs - this.lastPrune >= 1000) this.prune(nowMs);
    return { count: next.count, previous: next.previous, windowStart: next.start };
  }

  /** Drops buckets nothing reads any more: past their window AND the next one (`previous`). */
  prune(nowMs: number): void {
    this.lastPrune = nowMs;
    for (const [key, bucket] of this.buckets) if (bucket.start + 2 * bucket.size <= nowMs) this.buckets.delete(key);
  }

  /** Buckets held right now. */
  get size(): number {
    return this.buckets.size;
  }

  clear(): void {
    this.buckets.clear();
  }
}

export const SLIDING_RATE_LIMIT_TABLE = 'sb_rate_limits_sliding';

/** Migration for the D1 sliding store (also run by `ensureTable()`). */
export const SLIDING_RATE_LIMIT_MIGRATION = `CREATE TABLE IF NOT EXISTS ${SLIDING_RATE_LIMIT_TABLE} (
  key TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  previous INTEGER NOT NULL
)`;

/**
 * D1-backed sliding window. One upsert rolls the window (current → previous)
 * and returns both counters atomically. A hit stamped before the stored window
 * (a lagging isolate clock) counts in the stored window and never rolls it back.
 */
export class D1SlidingRateLimitStore implements SlidingRateLimitStore {
  constructor(private readonly db: D1Like) {}

  async ensureTable(): Promise<void> {
    await this.db.prepare(SLIDING_RATE_LIMIT_MIGRATION).run();
  }

  async hit(key: string, windowSeconds: number, nowMs: number): Promise<SlidingWindowHit> {
    const size = windowSeconds * 1000;
    const start = windowStart(nowMs, windowSeconds);
    // SQLite evaluates every SET expression against the OLD row, so the order is safe.
    const row = await this.db
      .prepare(
        `INSERT INTO ${SLIDING_RATE_LIMIT_TABLE} (key, window_start, count, previous) VALUES (?, ?, 1, 0)
         ON CONFLICT(key) DO UPDATE SET
           previous = CASE
             WHEN excluded.window_start <= window_start THEN previous
             WHEN excluded.window_start - window_start = ? THEN count
             ELSE 0 END,
           count = CASE WHEN excluded.window_start <= window_start THEN count + 1 ELSE 1 END,
           window_start = MAX(window_start, excluded.window_start)
         RETURNING count, previous, window_start`,
      )
      .bind(key, start, size)
      .first<{ count: number; previous: number; window_start: number }>();
    if (!row) throw new AppError('unavailable');
    return { count: Number(row.count), previous: Number(row.previous), windowStart: Number(row.window_start) };
  }

  /** Deletes rows idle for more than a window (`window_start` before `olderThanMs`). */
  async prune(olderThanMs: number): Promise<void> {
    await this.db.prepare(`DELETE FROM ${SLIDING_RATE_LIMIT_TABLE} WHERE window_start < ?`).bind(olderThanMs).run();
  }
}

/**
 * The sliding-window estimate: the previous window's hits weighted by how much
 * of it still lies inside the last `windowSeconds`, plus the current window's.
 * Pure; exported for tests and for anyone building another store.
 */
export function slidingVerdict(hit: SlidingWindowHit, limit: RateLimit, at: number): LimitVerdict {
  const size = limit.perSeconds * 1000;
  // Clamp: a store may return a window that started after `at` (another isolate's clock).
  const elapsed = Math.min(size, Math.max(0, at - hit.windowStart));
  const estimate = hit.previous * ((size - elapsed) / size) + hit.count;
  const exceeded = estimate > limit.max;

  // When would ONE more hit be admitted (estimate + 1 ≤ max), if nothing else arrives?
  let retryAt: number;
  if (!exceeded) {
    retryAt = at;
  } else if (hit.count + 1 <= limit.max) {
    // Later in this window, once enough of the previous window has slid out.
    const t = size * (1 - (limit.max - hit.count - 1) / hit.previous);
    retryAt = hit.windowStart + Math.ceil(t);
  } else {
    // The current window alone is full: wait into the next one, where it becomes "previous".
    const t = size * (1 - (limit.max - 1) / hit.count);
    retryAt = hit.windowStart + size + Math.ceil(t);
  }

  return {
    exceeded,
    remaining: Math.max(0, Math.floor(limit.max - estimate)),
    // Fully restored once the current window has slid out entirely.
    resetAt: hit.windowStart + 2 * size,
    retryAt: Math.max(retryAt, at),
  };
}

/**
 * Sliding-window rate limiting (the weighted two-window counter): no window
 * boundary where a client gets 2 × max in a burst. Same limits, keys, headers
 * and RateLimitError (429 + `Retry-After`) as `rateLimit()`; its counters never
 * share a bucket with the fixed limiter's. Rejected hits count too, so a client
 * that keeps hammering stays limited instead of being let back in by the slide.
 */
export function slidingRateLimit(
  limits: RateLimit | readonly RateLimit[],
  store: SlidingRateLimitStore,
  options: RateLimitOptions = {},
): Middleware {
  const list = validateLimits('slidingRateLimit', limits);
  return limiterMiddleware(list, 'sliding', options, async (key, limit, at) =>
    slidingVerdict(await store.hit(key, limit.perSeconds, at), limit, at),
  );
}
