import { describe, expect, it } from 'vitest';
import type { HttpContext, RateLimit } from '../contracts.js';
import {
  D1RateLimitStore,
  MemoryRateLimitStore,
  MemorySlidingRateLimitStore,
  RateLimitError,
  rateLimit,
  rateLimitKey,
  ipRateLimitSubject,
  type D1Like,
  type D1StatementLike,
  type RateLimitStore,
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

const T0 = 1_700_000_000_000 - (1_700_000_000_000 % 60_000); // start of a minute
const ctxFor = (ip: string | null, id?: number): HttpContext =>
  fakeContext(new Request('https://app.example.com/login', { method: 'POST' }), { ip, user: id === undefined ? null : user(id) });

async function stores(): Promise<[string, RateLimitStore][]> {
  const d1 = new D1RateLimitStore(await sqliteD1());
  await d1.ensureTable();
  return [
    ['memory', new MemoryRateLimitStore()],
    ['d1', d1],
  ];
}

describe.each(['memory', 'd1'])('rateLimit with the %s store', (kind) => {
  const make = async () => (await stores()).find(([k]) => k === kind)![1];

  it('allows up to max, then 429 with Retry-After and X-RateLimit-*', async () => {
    let now = T0 + 15_000;
    const mw = rateLimit({ max: 3, perSeconds: 60 }, await make(), { name: 'login', now: () => now });
    for (let i = 3; i >= 1; i--) {
      const res = await mw(ctxFor('198.51.100.1'), ok);
      expect(res.headers.get('X-RateLimit-Limit')).toBe('3');
      expect(res.headers.get('X-RateLimit-Remaining')).toBe(String(i - 1));
      expect(res.headers.get('X-RateLimit-Reset')).toBe(String((T0 + 60_000) / 1000));
    }
    const error = await mw(ctxFor('198.51.100.1'), ok).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    const rl = error as RateLimitError;
    expect(rl.code).toBe('rate_limited');
    expect(rl.status).toBe(429);
    expect(rl.headers['Retry-After']).toBe('45');
    expect(rl.headers['X-RateLimit-Remaining']).toBe('0');
    expect(rl.params).toEqual({ retryAfter: 45 });
    // The next window starts clean (fixed window).
    now = T0 + 60_000;
    expect((await mw(ctxFor('198.51.100.1'), ok)).headers.get('X-RateLimit-Remaining')).toBe('2');
  });

  it('keeps clients apart: other IPs and users have their own buckets', async () => {
    const mw = rateLimit({ max: 1, perSeconds: 60 }, await make(), { now: () => T0 });
    await mw(ctxFor('198.51.100.1'), ok);
    await expect(mw(ctxFor('198.51.100.1'), ok)).rejects.toBeInstanceOf(RateLimitError);
    await expect(mw(ctxFor('198.51.100.2'), ok)).resolves.toBeInstanceOf(Response);
    await expect(mw(ctxFor('198.51.100.1', 7), ok)).resolves.toBeInstanceOf(Response);
  });

  it('key collisions: user id 1 is not IP "1"; limiter names and custom keys cannot cross', async () => {
    const store = await make();
    const a = rateLimit({ max: 1, perSeconds: 60 }, store, { name: 'a', now: () => T0 });
    const ab = rateLimit({ max: 1, perSeconds: 60 }, store, { name: 'a|0', now: () => T0 });
    await a(ctxFor('1'), ok);
    await expect(a(ctxFor(null, 1), ok)).resolves.toBeInstanceOf(Response); // user:1 vs ip:1
    await expect(ab(ctxFor('1'), ok)).resolves.toBeInstanceOf(Response); // name "a|0" ≠ "a" + index 0
    // A custom key crafted to look like a default key lands elsewhere.
    const custom = rateLimit({ max: 1, perSeconds: 60, key: () => 'ip:1' }, store, { name: 'a', now: () => T0 });
    await expect(custom(ctxFor('9.9.9.9'), ok)).resolves.toBeInstanceOf(Response);
  });

  it('separators in parts are escaped', () => {
    const limit: RateLimit = { max: 1, perSeconds: 1 };
    expect(rateLimitKey('a|b', 0, limit, 'c', false)).not.toBe(rateLimitKey('a', 0, limit, 'b|c', false));
    expect(rateLimitKey('x', 0, limit, 'ip:1', true)).not.toBe(rateLimitKey('x', 0, limit, 'ip:1', false));
  });

  it('requests without a client IP share one bucket (fail closed, not open)', async () => {
    const mw = rateLimit({ max: 1, perSeconds: 60 }, await make(), { now: () => T0 });
    await mw(ctxFor(null), ok);
    await expect(mw(ctxFor(null), ok)).rejects.toBeInstanceOf(RateLimitError);
  });

  it('several limits: all must pass; Retry-After follows the longest exceeded window', async () => {
    const mw = rateLimit(
      [
        { max: 2, perSeconds: 1 },
        { max: 3, perSeconds: 3600 },
      ],
      await make(),
      { now: () => T0 },
    );
    await mw(ctxFor('198.51.100.9'), ok);
    const second = await mw(ctxFor('198.51.100.9'), ok);
    expect(second.headers.get('X-RateLimit-Remaining')).toBe('0');
    const e = (await mw(ctxFor('198.51.100.9'), ok).catch((x: unknown) => x)) as RateLimitError;
    expect(e).toBeInstanceOf(RateLimitError);
    expect(e.retryAfter).toBe(1);
    const e2 = (await mw(ctxFor('198.51.100.9'), ok).catch((x: unknown) => x)) as RateLimitError;
    expect(e2.retryAfter).toBe(Math.ceil((Math.floor(T0 / 3_600_000) * 3_600_000 + 3_600_000 - T0) / 1000));
    expect(e2.retryAfter).toBeGreaterThan(1);
  });
});

describe('rateLimit (store-independent)', () => {
  it('counts concurrent hits atomically on D1 (no lost updates)', async () => {
    const store = new D1RateLimitStore(await sqliteD1());
    await store.ensureTable();
    const results = await Promise.all(Array.from({ length: 50 }, () => store.hit('k', 60, T0)));
    expect(results.map((r) => r.count).sort((x, y) => x - y)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('prunes ended windows', async () => {
    const d1 = await sqliteD1();
    const store = new D1RateLimitStore(d1);
    await store.ensureTable();
    await store.hit('old', 60, T0);
    await store.prune(T0 + 60_000);
    expect((await store.hit('old', 60, T0)).count).toBe(1);
  });

  it('validates limits at boot', () => {
    const s = new MemoryRateLimitStore();
    expect(() => rateLimit([], s)).toThrow(TypeError);
    expect(() => rateLimit({ max: 0, perSeconds: 60 }, s)).toThrow(TypeError);
    expect(() => rateLimit({ max: 1, perSeconds: 0.5 }, s)).toThrow(TypeError);
  });

  it.each(['memory', 'd1'])('a lagging isolate clock never resets the %s fixed window', async (kind) => {
    const store = (await stores()).find(([k]) => k === kind)![1];
    for (let i = 0; i < 10; i++) await store.hit('k', 60, T0 + 60_005);
    const late = await store.hit('k', 60, T0 + 59_997); // 8 ms behind, previous window
    expect(late).toEqual({ count: 11, resetAt: T0 + 120_000 });
  });
});

describe('AUD-34: IPv6 counts by its /64, IPv4 by itself', () => {
  it('rotating addresses inside one /64 lands in one bucket', async () => {
    const store = new MemoryRateLimitStore();
    const mw = rateLimit({ max: 3, perSeconds: 60 }, store, { name: 'login', now: () => T0 });
    const rotated = ['2001:db8:1:2::1', '2001:db8:1:2::dead:beef', '2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '[2001:db8:1:2:abcd::7]'];
    for (const ip of rotated.slice(0, 3)) expect((await mw(ctxFor(ip), ok)).status).toBe(200);
    await expect(mw(ctxFor(rotated[3]!), ok)).rejects.toBeInstanceOf(RateLimitError);
    // The neighbouring /64 is someone else.
    expect((await mw(ctxFor('2001:db8:1:3::1'), ok)).status).toBe(200);
  });

  it('an IPv4-mapped IPv6 address is the IPv4 it maps', async () => {
    const store = new MemoryRateLimitStore();
    const mw = rateLimit({ max: 2, perSeconds: 60 }, store, { name: 'login', now: () => T0 });
    expect((await mw(ctxFor('203.0.113.9'), ok)).status).toBe(200);
    expect((await mw(ctxFor('::ffff:203.0.113.9'), ok)).status).toBe(200);
    await expect(mw(ctxFor('::ffff:cb00:7109'), ok)).rejects.toBeInstanceOf(RateLimitError);
    // IPv4 stays /32: the next address is its own bucket.
    expect((await mw(ctxFor('203.0.113.10'), ok)).status).toBe(200);
  });

  it('ipRateLimitSubject normalises spellings and leaves junk alone', () => {
    expect(ipRateLimitSubject('2001:DB8:0:0:1::5')).toBe('2001:db8:0:0::/64');
    expect(ipRateLimitSubject('::1')).toBe('0:0:0:0::/64');
    expect(ipRateLimitSubject('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(ipRateLimitSubject('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(ipRateLimitSubject('198.51.100.1')).toBe('198.51.100.1');
    expect(ipRateLimitSubject('not:an::ip::')).toBe('not:an::ip::');
  });
});

describe('AUD-38: the memory stores are bounded', () => {
  it('MemoryRateLimitStore drops ended windows past maxKeys, keeps live ones', async () => {
    const store = new MemoryRateLimitStore(100);
    for (let i = 0; i < 100; i++) await store.hit(`old-${i}`, 60, T0);
    expect(store.size).toBe(100);
    await store.hit('live', 60, T0 + 120_000); // 101 keys, the 100 old windows have ended
    expect(store.size).toBe(1);
    expect((await store.hit('live', 60, T0 + 120_001)).count).toBe(2);
    store.prune(T0 + 10 * 60_000);
    expect(store.size).toBe(0);
  });

  it('MemorySlidingRateLimitStore keeps a bucket while the next window still reads it', async () => {
    const store = new MemorySlidingRateLimitStore(1);
    await store.hit('a', 60, T0);
    store.prune(T0 + 60_000); // the next window weighs it: kept
    expect(store.size).toBe(1);
    expect((await store.hit('a', 60, T0 + 60_000)).previous).toBe(1);
    await store.hit('b', 60, T0 + 60_000);
    await store.hit('c', 60, T0 + 5 * 60_000); // past maxKeys: a and b are two windows old
    expect(store.size).toBe(1);
  });
});
