import { describe, expect, it } from 'vitest';
import type { HttpContext, RateLimit } from '../contracts.js';
import {
  D1SlidingRateLimitStore,
  MemoryRateLimitStore,
  MemorySlidingRateLimitStore,
  RateLimitError,
  rateLimit,
  slidingRateLimit,
  slidingVerdict,
  type D1Like,
  type D1StatementLike,
  type SlidingRateLimitStore,
} from './index.js';
import { fakeContext, ok, user } from './fake-context.test-helper.js';

// A real SQLite (node:sqlite) behind the D1 surface, so the upsert SQL is exercised for real.
async function sqliteD1(): Promise<D1Like> {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const statement = (sql: string, values: unknown[] = []): D1StatementLike => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...(values as never[])) ?? null) as T | null,
    run: async () => db.prepare(sql).run(...(values as never[])),
  });
  return { prepare: (sql: string) => statement(sql) };
}

const MIN = 60_000;
const T0 = 1_700_000_000_000 - (1_700_000_000_000 % MIN); // start of a minute
const ctxFor = (ip: string | null, id?: number): HttpContext =>
  fakeContext(new Request('https://app.example.com/login', { method: 'POST' }), { ip, user: id === undefined ? null : user(id) });

async function makeStore(kind: string): Promise<SlidingRateLimitStore> {
  if (kind === 'memory') return new MemorySlidingRateLimitStore();
  const store = new D1SlidingRateLimitStore(await sqliteD1());
  await store.ensureTable();
  return store;
}

/** Runs `n` requests at `at`; returns how many passed. */
async function burst(mw: ReturnType<typeof slidingRateLimit>, clock: { now: number }, at: number, n: number, ip = '198.51.100.1') {
  clock.now = at;
  let passed = 0;
  for (let i = 0; i < n; i++) {
    try {
      await mw(ctxFor(ip), ok);
      passed++;
    } catch (e) {
      if (!(e instanceof RateLimitError)) throw e;
    }
  }
  return passed;
}

describe.each(['memory', 'd1'])('slidingRateLimit with the %s store', (kind) => {
  const limit: RateLimit = { max: 10, perSeconds: 60 };

  it('closes the boundary burst a fixed window lets through (2 × max)', async () => {
    const clock = { now: T0 };
    const fixed = rateLimit(limit, new MemoryRateLimitStore(), { now: () => clock.now });
    const fixedPassed = (await burst(fixed, clock, T0 + 59_999, 10)) + (await burst(fixed, clock, T0 + MIN, 10));
    expect(fixedPassed).toBe(20); // the weakness

    const sliding = slidingRateLimit(limit, await makeStore(kind), { now: () => clock.now });
    expect(await burst(sliding, clock, T0 + 59_999, 10)).toBe(10);
    expect(await burst(sliding, clock, T0 + MIN, 10)).toBe(0);
  });

  it('frees capacity gradually as the previous window slides out', async () => {
    const clock = { now: T0 };
    const mw = slidingRateLimit(limit, await makeStore(kind), { now: () => clock.now });
    expect(await burst(mw, clock, T0 + 59_000, 10)).toBe(10);
    // Halfway into the next window, the previous 10 weigh 5 → 5 more fit.
    expect(await burst(mw, clock, T0 + MIN + 30_000, 5)).toBe(5);
    expect(await burst(mw, clock, T0 + MIN + 30_000, 1)).toBe(0);
    // Two windows later everything has slid out.
    expect(await burst(mw, clock, T0 + 3 * MIN, 10)).toBe(10);
  });

  it('a skipped window does not count as "previous"', async () => {
    const clock = { now: T0 };
    const mw = slidingRateLimit(limit, await makeStore(kind), { now: () => clock.now });
    expect(await burst(mw, clock, T0 + 1_000, 10)).toBe(10);
    expect(await burst(mw, clock, T0 + 2 * MIN + 1, 10)).toBe(10);
  });

  it('Retry-After is honest: a retry at that time passes, a second earlier does not', async () => {
    const clock = { now: T0 };
    const mw = slidingRateLimit({ max: 4, perSeconds: 60 }, await makeStore(kind), { now: () => clock.now });
    await burst(mw, clock, T0 + 50_000, 4);
    clock.now = T0 + MIN + 10_000;
    const e = (await mw(ctxFor('198.51.100.1'), ok).catch((x: unknown) => x)) as RateLimitError;
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.headers['Retry-After']).toBe(String(e.retryAfter));
    expect(e.headers['X-RateLimit-Remaining']).toBe('0');
    // A separate client with the same history, to probe the boundary without its own extra hits.
    const probe = async (at: number) => {
      const c = { now: T0 };
      const m = slidingRateLimit({ max: 4, perSeconds: 60 }, await makeStore(kind), { now: () => c.now });
      await burst(m, c, T0 + 50_000, 4);
      await burst(m, c, T0 + MIN + 10_000, 1); // the rejected hit, as above
      return burst(m, c, at, 1);
    };
    expect(await probe(T0 + MIN + 10_000 + e.retryAfter * 1000)).toBe(1);
    expect(await probe(T0 + MIN + 10_000 + (e.retryAfter - 1) * 1000)).toBe(0);
  });

  it('hammering keeps a client limited (rejected hits count)', async () => {
    const clock = { now: T0 };
    const mw = slidingRateLimit(limit, await makeStore(kind), { now: () => clock.now });
    await burst(mw, clock, T0 + 1_000, 10);
    expect(await burst(mw, clock, T0 + 2_000, 100)).toBe(0);
    // The 100 rejected hits fill the window: well into the next one there is still no room.
    expect(await burst(mw, clock, T0 + MIN + 50_000, 1)).toBe(0);
  });

  it('sends X-RateLimit-* on success', async () => {
    const clock = { now: T0 + 15_000 };
    const res = await slidingRateLimit(limit, await makeStore(kind), { now: () => clock.now })(ctxFor('198.51.100.1'), ok);
    expect(res.headers.get('X-RateLimit-Limit')).toBe('10');
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('9');
    expect(res.headers.get('X-RateLimit-Reset')).toBe(String((T0 + 2 * MIN) / 1000));
  });

  it('keeps clients and limiters apart (no key collisions)', async () => {
    const clock = { now: T0 };
    const store = await makeStore(kind);
    const a = slidingRateLimit({ max: 1, perSeconds: 60 }, store, { name: 'a', now: () => clock.now });
    const b = slidingRateLimit({ max: 1, perSeconds: 60 }, store, { name: 'a|0', now: () => clock.now });
    await a(ctxFor('1'), ok);
    await expect(a(ctxFor('1'), ok)).rejects.toBeInstanceOf(RateLimitError);
    await expect(a(ctxFor(null, 1), ok)).resolves.toBeInstanceOf(Response); // user:1 vs ip:1
    await expect(a(ctxFor('2'), ok)).resolves.toBeInstanceOf(Response);
    await expect(b(ctxFor('1'), ok)).resolves.toBeInstanceOf(Response);
  });

  it('a lagging isolate clock never rolls the window back or resets it', async () => {
    const store = await makeStore(kind);
    for (let i = 0; i < 10; i++) await store.hit('k', 60, T0 + MIN + 5);
    const late = await store.hit('k', 60, T0 + MIN - 3); // 8 ms behind, previous window
    expect(late).toEqual({ count: 11, previous: 0, windowStart: T0 + MIN });
  });
});

describe('sliding window (store-independent)', () => {
  it('counts concurrent hits atomically on D1 (no lost updates)', async () => {
    const store = new D1SlidingRateLimitStore(await sqliteD1());
    await store.ensureTable();
    const results = await Promise.all(Array.from({ length: 50 }, () => store.hit('k', 60, T0)));
    expect(results.map((r) => r.count).sort((x, y) => x - y)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('rolls current → previous on D1 exactly like the memory store', async () => {
    const d1 = new D1SlidingRateLimitStore(await sqliteD1());
    await d1.ensureTable();
    const mem = new MemorySlidingRateLimitStore();
    const times = [T0, T0 + 1, T0 + MIN, T0 + MIN + 2, T0 + MIN - 1, T0 + 2 * MIN, T0 + 5 * MIN, T0 + 6 * MIN];
    for (const t of times) expect(await d1.hit('k', 60, t)).toEqual(await mem.hit('k', 60, t));
  });

  it('prunes idle rows', async () => {
    const store = new D1SlidingRateLimitStore(await sqliteD1());
    await store.ensureTable();
    await store.hit('old', 60, T0);
    await store.prune(T0 + MIN);
    expect(await store.hit('old', 60, T0 + MIN)).toEqual({ count: 1, previous: 0, windowStart: T0 + MIN });
  });

  it('slidingVerdict weighs the previous window', () => {
    const limit = { max: 10, perSeconds: 60 };
    const hit = { count: 3, previous: 10, windowStart: T0 };
    expect(slidingVerdict(hit, limit, T0).exceeded).toBe(true); // 10 + 3
    expect(slidingVerdict(hit, limit, T0 + 45_000)).toMatchObject({ exceeded: false, remaining: 4 }); // 2.5 + 3
    // A window start in the future (clock skew) is clamped, not extrapolated.
    expect(slidingVerdict(hit, limit, T0 - 5_000).remaining).toBe(0);
  });

  it('validates limits at boot', () => {
    const s = new MemorySlidingRateLimitStore();
    expect(() => slidingRateLimit([], s)).toThrow(TypeError);
    expect(() => slidingRateLimit({ max: 0, perSeconds: 60 }, s)).toThrow(TypeError);
    expect(() => slidingRateLimit({ max: 1, perSeconds: 1.5 }, s)).toThrow(TypeError);
  });
});
