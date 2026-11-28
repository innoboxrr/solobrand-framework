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

/**
 * In-memory store, for tests and local dev. Not shared between isolates. Bounded (AUD-38):
 * past `maxKeys` buckets it drops the ones whose window ended (at most once a second), so
 * a stream of distinct clients cannot grow it forever; `prune(now)` does it on demand.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  private readonly buckets = new Map<string, { start: number; count: number; end: number }>();
  private lastPrune = Number.NEGATIVE_INFINITY;

  constructor(private readonly maxKeys = 10_000) {}

  async hit(key: string, windowSeconds: number, nowMs: number): Promise<RateLimitHit> {
    const start = windowStart(nowMs, windowSeconds);
    const bucket = this.buckets.get(key);
    // A hit stamped before the stored window (a lagging isolate clock) counts in
    // that window instead of resetting it.
    const kept = bucket && start <= bucket.start ? bucket : null;
    const next = kept ? { ...kept, count: kept.count + 1 } : { start, count: 1, end: start + windowSeconds * 1000 };
    this.buckets.set(key, next);
    if (this.buckets.size > this.maxKeys && nowMs - this.lastPrune >= 1000) this.prune(nowMs);
    return { count: next.count, resetAt: next.end };
  }

  /** Drops every bucket whose window ended at or before `nowMs`. */
  prune(nowMs: number): void {
    this.lastPrune = nowMs;
    for (const [key, bucket] of this.buckets) if (bucket.end <= nowMs) this.buckets.delete(key);
  }

  /** Buckets held right now. */
  get size(): number {
    return this.buckets.size;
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
 * A hit stamped before the stored window (isolate clocks differ by a few ms)
 * counts in the stored window; it never moves the window back and resets it.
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
        `INSERT INTO ${RATE_LIMIT_TABLE} (key, window_start, count) VALUES (?, ?, 1)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN excluded.window_start <= window_start THEN count + 1 ELSE 1 END,
           window_start = MAX(window_start, excluded.window_start)
         RETURNING count, window_start`,
      )
      .bind(key, start)
      .first<{ count: number; window_start: number }>();
    if (!row) throw new AppError('unavailable');
    return { count: Number(row.count), resetAt: Number(row.window_start) + windowSeconds * 1000 };
  }

  /** Deletes rows whose window ended before `olderThanMs`. Run it from a cron. */
  async prune(olderThanMs: number): Promise<void> {
    await this.db.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE window_start < ?`).bind(olderThanMs).run();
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

const HEX_GROUP = /^[0-9a-f]{1,4}$/;
const IPV4_TAIL = /(?:^|:)((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))$/;

/** The eight 16-bit groups of an IPv6 address, or `null` when it is not one. */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  const tail: number[] = [];
  const v4 = IPV4_TAIL.exec(text);
  if (v4) {
    const [a, b, c, d] = [v4[2], v4[3], v4[4], v4[5]].map(Number) as [number, number, number, number];
    tail.push((a << 8) | b, (c << 8) | d);
    text = text.slice(0, text.length - (v4[1] as string).length);
    if (text.endsWith(':') && !text.endsWith('::')) text = text.slice(0, -1);
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const split = (part: string | undefined): string[] => (part === undefined || part === '' ? [] : part.split(':'));
  const head = split(halves[0]);
  const rest = split(halves[1]);
  if (![...head, ...rest].every((g) => HEX_GROUP.test(g))) return null;
  const given = head.length + rest.length + tail.length;
  if (halves.length === 1 ? given !== 8 : given > 7) return null;
  const zeros = new Array<number>(8 - given).fill(0);
  return [...head.map((g) => parseInt(g, 16)), ...zeros, ...rest.map((g) => parseInt(g, 16)), ...tail];
}

/**
 * The bucket a client address counts in (AUD-34). IPv4 is its own /32; IPv6 counts by
 * its /64, the block one subscriber gets (rotating the low 64 bits — trivial for anyone
 * with a /64 — must not mint fresh buckets); an IPv4-mapped IPv6 (`::ffff:a.b.c.d`)
 * counts as that IPv4. Anything unparseable is used as is.
 */
export function ipRateLimitSubject(ip: string): string {
  const address = (ip.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').split('%')[0] ?? '').trim();
  if (!address.includes(':')) return address;
  const groups = ipv6Groups(address);
  if (!groups) return address;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [hi, lo] = [groups[6] as number, groups[7] as number];
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return `${groups.slice(0, 4).map((g) => g.toString(16)).join(':')}::/64`;
}

/** Default key: the user when authenticated, else the Cloudflare client IP (IPv6 by its /64). */
export function defaultRateLimitKey(ctx: HttpContext): string {
  if (ctx.user) return `user:${ctx.user.id}`;
  return `ip:${ctx.ip ? ipRateLimitSubject(ctx.ip) : 'unknown'}`;
}

/**
 * Builds the storage key. Every part is percent-encoded and joined with '|',
 * which encodeURIComponent always escapes, so a crafted part (a custom key
 * containing "|" or ":") can never land in another limiter's or user's bucket.
 * Custom keys are prefixed so they cannot impersonate `user:`/`ip:` keys.
 */
export function rateLimitKey(
  name: string,
  index: number,
  limit: RateLimit,
  subject: string,
  custom: boolean,
  algorithm: 'fixed' | 'sliding' = 'fixed',
): string {
  return [algorithm === 'fixed' ? 'rl' : 'rls', name, String(index), `${limit.max}/${limit.perSeconds}`, custom ? 'custom' : 'default', subject]
    .map(encodeURIComponent)
    .join('|');
}

/** What one limit says about one request. Internal to the limiters. */
export interface LimitVerdict {
  readonly exceeded: boolean;
  readonly remaining: number;
  /** `X-RateLimit-Reset`, epoch ms. */
  readonly resetAt: number;
  /** When a retry would be admitted, epoch ms (used for `Retry-After`). */
  readonly retryAt: number;
}

export function validateLimits(fn: string, limits: RateLimit | readonly RateLimit[]): readonly RateLimit[] {
  const list: readonly RateLimit[] = Array.isArray(limits) ? limits : [limits as RateLimit];
  if (list.length === 0) throw new TypeError(`${fn}: at least one limit`);
  for (const l of list) {
    if (!Number.isSafeInteger(l.max) || l.max < 1 || !Number.isSafeInteger(l.perSeconds) || l.perSeconds < 1) {
      throw new TypeError(`${fn}: max and perSeconds must be positive integers`);
    }
  }
  return list;
}

/**
 * The middleware both limiters share: every limit counts the hit; the request
 * passes only if none is exceeded. Headers show the exceeded limit that frees
 * up last, else the tightest one.
 */
export function limiterMiddleware(
  list: readonly RateLimit[],
  algorithm: 'fixed' | 'sliding',
  options: RateLimitOptions,
  check: (key: string, limit: RateLimit, at: number) => Promise<LimitVerdict>,
): Middleware {
  const name = options.name ?? 'default';
  const now = options.now ?? (() => Date.now());

  return async (ctx, next) => {
    const at = now();
    let shown: { limit: RateLimit; verdict: LimitVerdict } | null = null;
    let exceeded: { limit: RateLimit; verdict: LimitVerdict } | null = null;

    for (const [index, limit] of list.entries()) {
      const subject = limit.key ? limit.key(ctx) : defaultRateLimitKey(ctx);
      const key = rateLimitKey(name, index, limit, subject, limit.key !== undefined, algorithm);
      const verdict = await check(key, limit, at);
      if (!shown || verdict.remaining < shown.verdict.remaining) shown = { limit, verdict };
      if (verdict.exceeded && (!exceeded || verdict.retryAt > exceeded.verdict.retryAt)) exceeded = { limit, verdict };
    }
    if (exceeded) shown = exceeded;
    if (!shown) return next();

    const headers: Record<string, string> = {
      'X-RateLimit-Limit': String(shown.limit.max),
      'X-RateLimit-Remaining': String(exceeded ? 0 : shown.verdict.remaining),
      'X-RateLimit-Reset': String(Math.ceil(shown.verdict.resetAt / 1000)),
    };
    if (exceeded) {
      const retryAfter = Math.max(1, Math.ceil((exceeded.verdict.retryAt - at) / 1000));
      throw new RateLimitError(retryAfter, { ...headers, 'Retry-After': String(retryAfter) });
    }

    const response = mutable(await next());
    if (response.status !== 101) {
      for (const [k, v] of Object.entries(headers)) response.headers.set(k, v);
    }
    return response;
  };
}

/**
 * Fixed-window rate limiting with one or more limits (all must pass; every
 * limit counts the hit). Sends `X-RateLimit-Limit/Remaining/Reset` for the
 * tightest limit and, when exceeded, raises RateLimitError (429) with `Retry-After`.
 * A client can send up to 2 × max around a window boundary; use
 * `slidingRateLimit()` where that burst matters (login, password reset).
 */
export function rateLimit(limits: RateLimit | readonly RateLimit[], store: RateLimitStore, options: RateLimitOptions = {}): Middleware {
  const list = validateLimits('rateLimit', limits);
  return limiterMiddleware(list, 'fixed', options, async (key, limit, at) => {
    const hit = await store.hit(key, limit.perSeconds, at);
    return {
      exceeded: hit.count > limit.max,
      remaining: Math.max(0, limit.max - hit.count),
      resetAt: hit.resetAt,
      retryAt: hit.resetAt,
    };
  });
}
