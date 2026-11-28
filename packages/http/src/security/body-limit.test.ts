import { describe, expect, it } from 'vitest';
import { bodyLimit, readLimited } from './index.js';
import { fakeContext } from './fake-context.test-helper.js';

function streamOf(chunks: number, size: number, onPull?: () => void): ReadableStream<Uint8Array> {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.();
      if (sent >= chunks) return controller.close();
      sent++;
      controller.enqueue(new Uint8Array(size).fill(97));
    },
  });
}

function chunked(body: ReadableStream<Uint8Array>, headers: Record<string, string> = {}): Request {
  return new Request('https://app.example.com/upload', { method: 'POST', body, headers, duplex: 'half' } as RequestInit);
}

const echo = async (ctx: { request: Request }): Promise<Response> => new Response(await ctx.request.text());

describe('bodyLimit', () => {
  it('lets a body within the limit through, still readable by the handler', async () => {
    const ctx = fakeContext(new Request('https://app.example.com/', { method: 'POST', body: 'hello' }));
    const res = await bodyLimit(5)(ctx, () => echo(ctx));
    expect(await res.text()).toBe('hello');
  });

  it('refuses by Content-Length before reading anything', async () => {
    let pulls = 0;
    const ctx = fakeContext(chunked(streamOf(1000, 1024, () => pulls++), { 'Content-Length': '1024000' }));
    await expect(bodyLimit(1024)(ctx, () => echo(ctx))).rejects.toMatchObject({ code: 'payload_too_large', status: 413 });
    expect(pulls).toBeLessThanOrEqual(1);
  });

  it('refuses an oversized chunked body (no Content-Length) and stops reading near the limit', async () => {
    let pulls = 0;
    const ctx = fakeContext(chunked(streamOf(10_000, 1024, () => pulls++)));
    let reached = false;
    await expect(
      bodyLimit(4096)(ctx, async () => {
        reached = true;
        return new Response();
      }),
    ).rejects.toMatchObject({ code: 'payload_too_large', status: 413, params: { max: 4096 } });
    expect(reached).toBe(false);
    expect(pulls).toBeLessThan(20);
  });

  it('refuses a body that lies with a small Content-Length', async () => {
    const ctx = fakeContext(chunked(streamOf(10, 1024), { 'Content-Length': '10' }));
    await expect(bodyLimit(100)(ctx, () => echo(ctx))).rejects.toMatchObject({ code: 'payload_too_large' });
  });

  it('refuses a malformed Content-Length', async () => {
    for (const cl of ['1e9', '-1', '10, 20', '0x10']) {
      const req = new Request('https://app.example.com/', { method: 'POST', body: 'x', headers: { 'Content-Length': cl } });
      // Some runtimes normalise Content-Length; only assert when the header survived.
      if (req.headers.get('Content-Length') !== cl) continue;
      await expect(bodyLimit(100)(fakeContext(req), () => echo(fakeContext(req)))).rejects.toBeTruthy();
    }
  });

  it('accepts a body of exactly the limit and an empty body', async () => {
    const ctx = fakeContext(chunked(streamOf(4, 1024)));
    const res = await bodyLimit(4096)(ctx, () => echo(ctx));
    expect((await res.text()).length).toBe(4096);
    const empty = fakeContext(new Request('https://app.example.com/'));
    expect((await bodyLimit(0)(empty, async () => new Response('ok'))).status).toBe(200);
  });

  it('readLimited returns the bytes under the limit', async () => {
    expect((await readLimited(streamOf(2, 3), 6)).byteLength).toBe(6);
    await expect(readLimited(streamOf(2, 3), 5)).rejects.toMatchObject({ code: 'payload_too_large' });
    expect((await readLimited(null, 0)).byteLength).toBe(0);
  });

  it('validates its argument', () => {
    expect(() => bodyLimit(-1)).toThrow(TypeError);
    expect(() => bodyLimit(1.5)).toThrow(TypeError);
  });
});
