import { AppError } from '@solobrand/core';
import type { HttpContext, Middleware, RateLimit } from '../contracts.js';
import { mutable } from './util.js';

export interface RateLimitHit {
  /** Hits in the current window, this one included. */
  readonly count: number;
  /** When the current window ends, epoch milliseconds. */
  readonly resetAt: number;
}

/** Fixed-window counter. `hit` must count and read atomically. */
export interface RateLimitStore {
  hit(key: string, windowSeconds: number, nowMs: number): Promise<RateLimitHit>;
}

export function windowStart(nowMs: number, windowSeconds: number): number {
  const size = windowSeconds * 1000;
  return Math.floor(nowMs / size) * size;
}

/** In-memory store, for tests and local dev. Not shared between isolates. */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { start: number; count: number }>();

  async hit(key: string, windowSeconds: number, nowMs: number): Promise<RateLimitHit> {
    const start = windowStart(nowMs, windowSeconds);
    const bucket = this.buckets.get(key);
    const next = bucket && bucket.start === start ? { start, count: bucket.count + 1 } : { start, count: 1 };
    this.buckets.set(key, next);
    return { count: next.count, resetAt: start + windowSeconds * 1000 };
  }

  clear(): void {
    this.buckets.clear();
  }
}

/** The part of a D1 binding this store uses; a real `D1Database` satisfies it. */
export interface D1Like {
  prepare(query: string): D1StatementLike;
}
export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export const RATE_LIMIT_TABLE = 'sb_rate_limits';

/** Migration for the D1 store (also run by `D1RateLimitStore.ensureTable()`). */
export const RATE_LIMIT_MIGRATION = `CREATE TABLE IF NOT EXISTS ${RATE_LIMIT_TABLE} (
  key TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
)`;

/**
 * D1-backed fixed window. One statement upserts and returns the count, so two
 * concurrent hits cannot both read the same value (SQLite runs it atomically).
 */
export class D1RateLimitStore implements RateLimitStore {
  constructor(private readonly db: D1Like) {}

  async ensureTable(): Promise<void> {
    await this.db.prepare(RATE_LIMIT_MIGRATION).run();
  }

  async hit(key: string, windowSeconds: number, nowMs: number): Promise<RateLimitHit> {
    const start = windowStart(nowMs, windowSeconds);
    const row = await this.db
      .prepare(
        `INSERT INTO ${RATE_LIMIT_TABLE} (key, window_start, count) VALUES (?1, ?2, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
           window_start = excluded.window_start
         RETURNING count, window_start`,
      )
      .bind(key, start)
      .first<{ count: number; window_start: number }>();
    if (!row) throw new AppError('unavailable');
    return { count: Number(row.count), resetAt: Number(row.window_start) + windowSeconds * 1000 };
  }

  /** Deletes rows whose window ended before `olderThanMs`. Run it from a cron. */
  async prune(olderThanMs: number): Promise<void> {
    await this.db.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE window_start < ?1`).bind(olderThanMs).run();
  }
}

/** AppError('rate_limited') carrying the headers the response must send. */
export class RateLimitError extends AppError {
  constructor(
    readonly retryAfter: number,
    readonly headers: Readonly<Record<string, string>>,
  ) {
    super('rate_limited', 'security.rate_limited', { params: { retryAfter } });
  }
}

export interface RateLimitOptions {
  /** Namespaces the counters so two limiters never share a bucket (default 'default'). */
  readonly name?: string;
  /** Epoch ms; injectable for tests. */
  readonly now?: () => number;
}

/** Default key: the user when authenticated, else the Cloudflare client IP. */
export function defaultRateLimitKey(ctx: HttpContext): string {
  if (ctx.user) return `user:${ctx.user.id}`;
  return `ip:${ctx.ip ?? 'unknown'}`;
}

/**
 * Builds the storage key. Every part is percent-encoded and joined with '|',
 * which encodeURIComponent always escapes, so a crafted part (a custom key
 * containing "|" or ":") can never land in another limiter's or user's bucket.
 * Custom keys are prefixed so they cannot impersonate `user:`/`ip:` keys.
 */
export function rateLimitKey(name: string, index: number, limit: RateLimit, subject: string, custom: boolean): string {
  return ['rl', name, String(index), `${limit.max}/${limit.perSeconds}`, custom ? 'custom' : 'default', subject]
    .map(encodeURIComponent)
    .join('|');
}

/**
 * Fixed-window rate limiting with one or more limits (all must pass; every
 * limit counts the hit). Sends `X-RateLimit-Limit/Remaining/Reset` for the
 * tightest limit and, when exceeded, raises RateLimitError (429) with `Retry-After`.
 */
export function rateLimit(limits: RateLimit | readonly RateLimit[], store: RateLimitStore, options: RateLimitOptions = {}): Middleware {
  const list: readonly RateLimit[] = Array.isArray(limits) ? limits : [limits as RateLimit];
  if (list.length === 0) throw new TypeError('rateLimit: at least one limit');
  for (const l of list) {
    if (!Number.isSafeInteger(l.max) || l.max < 1 || !Number.isSafeInteger(l.perSeconds) || l.perSeconds < 1) {
      throw new TypeError('rateLimit: max and perSeconds must be positive integers');
    }
  }
  const name = options.name ?? 'default';
  const now = options.now ?? (() => Date.now());

  return async (ctx, next) => {
    const at = now();
    type Shown = { limit: RateLimit; hit: RateLimitHit; remaining: number };
    let tightest: Shown | null = null;
    let exceeded: { limit: RateLimit; hit: RateLimitHit } | null = null;

    for (const [index, limit] of list.entries()) {
      const subject = limit.key ? limit.key(ctx) : defaultRateLimitKey(ctx);
      const hit = await store.hit(rateLimitKey(name, index, limit, subject, limit.key !== undefined), limit.perSeconds, at);
      const remaining = Math.max(0, limit.max - hit.count);
      if (!tightest || remaining < tightest.remaining) tightest = { limit, hit, remaining };
      if (hit.count > limit.max && (!exceeded || hit.resetAt > exceeded.hit.resetAt)) exceeded = { limit, hit };
    }

    const shown: Shown | null = exceeded ? { limit: exceeded.limit, hit: exceeded.hit, remaining: 0 } : tightest;
    if (!shown) return next();
    const headers: Record<string, string> = {
      'X-RateLimit-Limit': String(shown.limit.max),
      'X-RateLimit-Remaining': String(shown.remaining),
      'X-RateLimit-Reset': String(Math.ceil(shown.hit.resetAt / 1000)),
    };
    if (exceeded) {
      const retryAfter = Math.max(1, Math.ceil((exceeded.hit.resetAt - at) / 1000));
      throw new RateLimitError(retryAfter, { ...headers, 'Retry-After': String(retryAfter) });
    }

    const response = mutable(await next());
    if (response.status !== 101) {
      for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
    }
    return response;
  };
}
