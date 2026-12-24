import { describe, expect, it } from 'vitest';
import { fakeContext } from './fake-context.test-helper.js';
import { D1RateLimitStore, D1SlidingRateLimitStore, pruneRateLimits, rateLimit, slidingRateLimit, type D1Like, type D1StatementLike, type Middleware } from './index.js';

const NOW = Date.parse('2026-12-08T03:17:00Z');
const DAY = 86_400;

async function sqlite() {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const writes: number[] = [];
  const statement = (sql: string, values: unknown[] = []): D1StatementLike => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T,>() => (db.prepare(sql).get(...(values as never[])) ?? null) as T | null,
    // As D1 says it: the count is in `meta`.
    run: async () => {
      const changes = Number(db.prepare(sql).run(...(values as never[])).changes);
      if (sql.startsWith('DELETE')) writes.push(changes);
      return { meta: { changes } };
    },
  });
  const d1: D1Like = { prepare: (sql) => statement(sql) };
  const keys = (table: string) => (db.prepare(`select key from ${table} order by key`).all() as { key: string }[]).map((r) => r.key);
  return { db, d1, keys, writes };
}
const hit = async (mw: Middleware, ip = '203.0.113.7'): Promise<number> => mw(fakeContext(new Request('https://app.test/x'), { ip }), async () => new Response('ok')).then((r) => r.status, (e: { code?: string }) => (e.code === 'rate_limited' ? 429 : 500));

describe('pruneRateLimits', () => {
  it('deletes what the limiters themselves wrote once its window is over, whatever is in its name or key', async () => {
    const { d1, keys } = await sqlite();
    const store = new D1RateLimitStore(d1);
    await store.ensureTable();
    const at = (ago: number) => ({ now: () => NOW - ago * 1000 });
    await hit(rateLimit([{ max: 5, perSeconds: 60 }, { max: 9, perSeconds: 30 * DAY }], store, { name: 'plugin:acme.shop/9|1%2F7', ...at(3600) }));
    await hit(rateLimit({ max: 5, perSeconds: 60, key: () => 'a|b/60|%2F' }, store, { name: 'x', ...at(3600) }));
    await hit(rateLimit({ max: 5, perSeconds: DAY }, store, { name: 'day', ...at(2 * DAY) }));
    await hit(rateLimit({ max: 5, perSeconds: DAY }, store, { name: 'today', ...at(60) }));
    expect(keys('sb_rate_limits')).toHaveLength(5);
    expect(await pruneRateLimits(d1, NOW)).toEqual({ deleted: 3, more: false });
    expect(keys('sb_rate_limits').map((k) => k.split('|').slice(1, 4).map(decodeURIComponent))).toEqual([['plugin:acme.shop/9|1%2F7', '1', `9/${30 * DAY}`], ['today', '0', `5/${DAY}`]]);
  });

  it('never gives a visitor their limit back: one who used it up is still refused after the purge', async () => {
    const { d1 } = await sqlite();
    const store = new D1RateLimitStore(d1);
    await store.ensureTable();
    let now = Math.floor(NOW / (30 * DAY * 1000)) * 30 * DAY * 1000;
    const mw = rateLimit({ max: 1, perSeconds: 30 * DAY }, store, { now: () => now });
    expect([await hit(mw), await hit(mw)]).toEqual([200, 429]);
    now += (30 * DAY - 1) * 1000;
    await pruneRateLimits(d1, now);
    expect(await hit(mw)).toBe(429);
    // Just over: kept a minute more, for a clock that runs behind.
    await pruneRateLimits(d1, now + 30_000);
    expect(await hit(mw)).toBe(429);
    expect((await pruneRateLimits(d1, now + 62_000)).deleted).toBe(1);
  });

  it('a sliding window counts for one more: it goes after two', async () => {
    const { d1, keys } = await sqlite();
    const store = new D1SlidingRateLimitStore(d1);
    await store.ensureTable();
    const start = Math.floor(NOW / 3_600_000) * 3_600_000;
    await hit(slidingRateLimit({ max: 5, perSeconds: 3600 }, store, { now: () => start }));
    await pruneRateLimits(d1, start + 2 * 3_600_000);
    expect(keys('sb_rate_limits_sliding')).toHaveLength(1);
    await pruneRateLimits(d1, start + 2 * 3_600_000 + 60_000);
    expect(keys('sb_rate_limits_sliding')).toEqual([]);
  });

  it('in batches, up to a bound; the next run goes on where it stopped', async () => {
    const { db, d1, keys, writes } = await sqlite();
    await new D1RateLimitStore(d1).ensureTable();
    const insert = db.prepare('insert into sb_rate_limits values (?, ?, 1)');
    for (let i = 0; i < 25; i++) insert.run(`rl|cart|0|5%2F60|default|ip%3A${i}`, NOW - DAY * 1000);
    expect(await pruneRateLimits(d1, NOW, { batch: 10, batches: 2 })).toEqual({ deleted: 20, more: true });
    expect(writes).toEqual([10, 10]);
    expect(await pruneRateLimits(d1, NOW, { batch: 10, batches: 2 })).toEqual({ deleted: 5, more: false });
    expect(keys('sb_rate_limits')).toEqual([]);
  });

  it('a key it does not understand stays; tables the app never made are nothing to do; any other failure is told', async () => {
    const { db, d1, keys } = await sqlite();
    expect(await pruneRateLimits(d1, NOW)).toEqual({ deleted: 0, more: false });
    await new D1RateLimitStore(d1).ensureTable();
    for (const key of ['mine', 'other|cart|0|5%2F60|default|x', 'rl|cart|0|5%2Fx|default|x', 'rl|cart|0|5|default|x', 'rl|a|b']) db.prepare('insert into sb_rate_limits values (?, 0, 1)').run(key);
    expect((await pruneRateLimits(d1, NOW)).deleted).toBe(0);
    expect(keys('sb_rate_limits')).toHaveLength(5);
    await expect(pruneRateLimits({ prepare: () => { throw new Error('D1_ERROR'); } }, NOW)).rejects.toThrow('D1_ERROR');
  });
});
