/** T-RC-1, T-RC-5 — body size and rate-limit bypasses. */
import { describe, expect, it } from 'vitest';
import { bodyLimit, defaultRateLimitKey, MemoryRateLimitStore, rateLimit } from '../targets.js';
import { ctx, run, sessionUser } from '../helpers/context.js';

function chunked(totalBytes: number, chunk = 64 * 1024): { stream: ReadableStream<Uint8Array>; pulled: () => number } {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) return controller.close();
      const n = Math.min(chunk, totalBytes - sent);
      sent += n;
      controller.enqueue(new Uint8Array(n));
    },
  });
  return { stream, pulled: () => sent };
}

describe('body limit (T-RC-1)', () => {
  it('a chunked body with no Content-Length is cut near the limit, not read to the end', async () => {
    const { stream, pulled } = chunked(64 * 1024 * 1024);
    const r = await run(bodyLimit(1024 * 1024), ctx({ method: 'POST', body: stream }));
    expect(r.status).toBe(413);
    expect(pulled()).toBeLessThan(4 * 1024 * 1024);
  });

  it('an understated Content-Length does not let a big body through', async () => {
    const body = new Uint8Array(2 * 1024 * 1024);
    const req = ctx({ method: 'POST', body, headers: { 'Content-Length': '10' } });
    const r = await run(bodyLimit(1024 * 1024), req);
    expect(r.status).toBe(413);
  });

  it.each(['1e9', '-1', '0x10', '10, 20'])('a malformed Content-Length %j is refused', async (len) => {
    const r = await run(bodyLimit(1024), ctx({ method: 'POST', body: 'x', headers: { 'Content-Length': len } }));
    expect(r.status).toBeGreaterThanOrEqual(400);
  });
});

describe('rate limit keys (T-RC-5)', () => {
  it('X-Forwarded-For / X-Real-IP never change the bucket (only CF-Connecting-IP via ctx.ip)', () => {
    const a = defaultRateLimitKey(ctx({ ip: '198.51.100.1', headers: { 'X-Forwarded-For': '1.1.1.1', 'X-Real-IP': '2.2.2.2' } }));
    const b = defaultRateLimitKey(ctx({ ip: '198.51.100.1', headers: { 'X-Forwarded-For': '3.3.3.3' } }));
    expect(a).toBe(b);
  });

  it('rotating X-Forwarded-For does not reset the counter', async () => {
    const store = new MemoryRateLimitStore();
    const mw = rateLimit({ max: 3, perSeconds: 60 }, store, { name: 'login', now: () => 1_000_000 });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await run(mw, ctx({ method: 'POST', ip: '198.51.100.9', headers: { 'X-Forwarded-For': `10.0.0.${i}` } }))).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429, 429]);
  });

  it('a user id cannot collide with an IP bucket, and a custom key cannot impersonate either', async () => {
    const store = new MemoryRateLimitStore();
    const limit = { max: 1, perSeconds: 60 };
    const now = () => 5_000_000;
    const byUser = rateLimit(limit, store, { name: 'x', now });
    await run(byUser, ctx({ user: sessionUser(1) }));
    expect((await run(byUser, ctx({ ip: '1' }))).status).toBe(200);
    const custom = rateLimit({ ...limit, key: () => 'user:1' }, store, { name: 'x', now });
    expect((await run(custom, ctx())).status).toBe(200);
  });
});
