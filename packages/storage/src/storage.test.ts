import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { DEFAULT_MAX_BYTES, HARD_MAX_BYTES, createStorage, createStorageWith, isStrongSecret, userKey } from './index.js';
import { memoryR2 } from './memory-r2.test-helper.js';

export const SECRET = 'q8Vn2-Lz_0aR7tKx3mWp9cYb4HsJ6dEf1gUiOkNlZrT';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const text = (s: string) => new TextEncoder().encode(s);

/** A stream of `chunks` chunks of `size` bytes, counting how many were pulled. */
function chunked(chunks: number, size: number, first?: Uint8Array): { stream: ReadableStream<Uint8Array>; pulled: () => number; cancelled: () => boolean } {
  let pulled = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (pulled >= chunks) return c.close();
        c.enqueue(pulled === 0 && first ? first : new Uint8Array(size).fill(0x61));
        pulled++;
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulled: () => pulled, cancelled: () => cancelled };
}

const setup = () => {
  const bucket = memoryR2();
  return { bucket, storage: createStorage(bucket, SECRET) };
};

describe('createStorage', () => {
  it('refuses a weak secret (SEC-012)', () => {
    for (const s of ['short', 'change-me-to-32-or-more-random-characters', 'a'.repeat(64), 'CHANGEME' + 'x1y2z3w4'.repeat(4)]) {
      expect(isStrongSecret(s)).toBe(false);
      expect(() => createStorage(memoryR2(), s)).toThrow(expect.objectContaining({ messageKey: 'storage.errors.app_key_missing' }));
    }
    expect(isStrongSecret(SECRET)).toBe(true);
    expect(isStrongSecret(undefined)).toBe(false);
  });

  it.each([
    'CHANGE_ME_CHANGE_ME_CHANGE_ME_X1q2w3e4r5t6y7',
    'change_me-Xq9Lz2Vb7Nm4Kd8Rt3Yw6Hs1Jf5Gp0Ua2Ec',
    'abcdefghabcdefghabcdefghabcdefghabcdefghabcdefgh',
    'Xy7Kq2Lm9Vb4Xy7Kq2Lm9Vb4Xy7Kq2Lm9Vb4Xy7Kq2Lm9Vb4',
    'my-super-app-key-2026-production!',
    'thisIsMySecretSigningKeyForTheApp2026Prod',
    'Pa_ss_wo_rd-Xq9Lz2Vb7Nm4Kd8Rt3Yw6Hs1Jf5Gp0U',
    'q8Vn2-Lz_0aR7tKx3mWp9cYb4HsJ6dEf1gUiOkNlZr', // 42: one short of 32 bytes
    'deadbeefcafef00d1122334455667788',
    'a sentence that is long enough to pass length',
  ])('SEC-017: refuses the typed secret %j', (s) => {
    expect(isStrongSecret(s)).toBe(false);
  });

  it('SEC-017: accepts what sb new / sb dev write (32 random bytes) in base64url, base64 and hex', () => {
    for (let i = 0; i < 50; i++) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const b64 = btoa(String.fromCharCode(...bytes));
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      // A random key can contain a placeholder word only with negligible probability.
      expect([b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), b64, hex].every(isStrongSecret)).toBe(true);
    }
  });
});

describe('AUD-07: put holds an upload in memory once', () => {
  it('caps any put at 25 MiB', () => {
    expect(HARD_MAX_BYTES).toBe(25 * 1024 * 1024);
  });

  it('an in-memory body goes to R2 as is, not copied', async () => {
    const bucket = memoryR2();
    const seen: unknown[] = [];
    const real = bucket.put.bind(bucket);
    (bucket as { put: unknown }).put = (key: string, value: unknown, o?: R2PutOptions) => (seen.push(value), real(key, value as ArrayBuffer, o));
    const storage = createStorage(bucket, SECRET);
    const buf = new TextEncoder().encode('hello').buffer;
    expect((await storage.put('a.txt', buf as ArrayBuffer, { contentType: 'text/plain' })).ok).toBe(true);
    expect((seen[0] as Uint8Array).buffer).toBe(buf);
  });

  it('a multi-chunk stream is handed to R2 through FixedLengthStream, never concatenated', async () => {
    const lengths: number[] = [];
    class FakeFixed extends TransformStream<Uint8Array, Uint8Array> {
      constructor(length: number) {
        super();
        lengths.push(length);
      }
    }
    const g = globalThis as { FixedLengthStream?: unknown };
    g.FixedLengthStream = FakeFixed;
    try {
      const bucket = memoryR2();
      const seen: unknown[] = [];
      const real = bucket.put.bind(bucket);
      (bucket as { put: unknown }).put = (key: string, value: unknown, o?: R2PutOptions) => (seen.push(value), real(key, value as ArrayBuffer, o));
      const storage = createStorage(bucket, SECRET);
      const r = await storage.put('big.txt', chunked(4, 300).stream, { contentType: 'text/plain' });
      expect(r.ok && r.value.size).toBe(1200);
      expect(lengths).toEqual([1200]);
      expect(seen[0]).toBeInstanceOf(ReadableStream);
      expect(bucket.objects.get('big.txt')?.bytes.byteLength).toBe(1200);
    } finally {
      delete g.FixedLengthStream;
    }
  });

  it('a FixedLengthStream that breaks aborts the upload instead of hanging', async () => {
    class Broken extends TransformStream<Uint8Array, Uint8Array> {
      constructor(_length: number) {
        super({
          transform() {
            throw new Error('boom');
          },
        });
      }
    }
    const g = globalThis as { FixedLengthStream?: unknown };
    g.FixedLengthStream = Broken;
    try {
      const storage = createStorage(memoryR2(), SECRET);
      await expect(storage.put('x.txt', chunked(3, 10).stream, { contentType: 'text/plain' })).rejects.toThrow();
    } finally {
      delete g.FixedLengthStream;
    }
  });

  it('outside Workers the chunks are joined once; magic bytes are read across short chunks', async () => {
    const { bucket, storage } = setup();
    const parts = [PNG.subarray(0, 3), PNG.subarray(3, 9), PNG.subarray(9)];
    let i = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        const part = parts[i++];
        if (part) c.enqueue(part);
        else c.close();
      },
    });
    const r = await storage.put('a.png', stream, { contentType: 'image/png' });
    expect(r.ok).toBe(true);
    expect(bucket.objects.get('a.png')?.bytes).toEqual(PNG);
    // HTML split over tiny chunks is still caught.
    const html = ['<', 'ht', 'ml><script>x</script>'].map((s) => new TextEncoder().encode(s));
    let j = 0;
    const evil = new ReadableStream<Uint8Array>({
      pull(c) {
        const part = html[j++];
        if (part) c.enqueue(part);
        else c.close();
      },
    });
    const bad = await storage.put('b.txt', evil, { contentType: 'text/plain' });
    expect(!bad.ok && bad.error.messageKey).toBe('storage.errors.content_mismatch');
  });

  it('an empty stream stores an empty file', async () => {
    const { storage } = setup();
    const r = await storage.put('empty.txt', new ReadableStream({ start: (c) => c.close() }), { contentType: 'text/plain' });
    expect(r.ok && r.value.size).toBe(0);
  });
});

describe('put', () => {
  it('stores a valid file and returns its metadata', async () => {
    const { bucket, storage } = setup();
    const r = await storage.put(userKey(1, 'a.png'), PNG.buffer, { contentType: 'image/PNG', accept: ['image/png'] });
    expect(r).toEqual({ ok: true, value: { key: 'users/1/a.png', size: PNG.byteLength, contentType: 'image/png', uploadedAt: '2026-11-28T00:00:00.000Z' } });
    expect(bucket.objects.get('users/1/a.png')?.contentType).toBe('image/png');
  });

  it('accepts strings, typed arrays and streams', async () => {
    const { storage } = setup();
    expect((await storage.put('a.txt', 'hello', { contentType: 'text/plain' })).ok).toBe(true);
    expect((await storage.put('b.txt', text('hello') as unknown as ArrayBuffer, { contentType: 'text/plain' })).ok).toBe(true);
    const { stream } = chunked(3, 10);
    const r = await storage.put('c.txt', stream, { contentType: 'text/plain' });
    expect(r.ok && r.value.size).toBe(30);
  });

  it('falls back to its own metadata when the bucket returns null', async () => {
    const bucket = memoryR2();
    const real = bucket.put.bind(bucket);
    (bucket as { put: unknown }).put = async (...args: Parameters<typeof real>) => {
      await real(...args);
      return null;
    };
    const storage = createStorageWith(bucket, SECRET, { now: () => Date.parse('2026-01-01T00:00:00Z') });
    const r = await storage.put('x.txt', 'abc', { contentType: 'text/plain' });
    expect(r).toEqual({ ok: true, value: { key: 'x.txt', size: 3, contentType: 'text/plain', uploadedAt: '2026-01-01T00:00:00.000Z' } });
  });

  describe('keys (T-ST-1)', () => {
    it.each(['../users/2/x', '/abs', 'a\\b', 'a\u0000b', '%2e%2e/x', 'users/1/../2/x'])('refuses %j and touches nothing', async (key) => {
      const { bucket, storage } = setup();
      const r = await storage.put(key, 'x', { contentType: 'text/plain' });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error.messageKey).toBe('storage.errors.invalid_key');
      expect(bucket.calls).toEqual([]);
    });
  });

  describe('size cap counted on the stream (T-RC-6)', () => {
    it('refuses one byte over the cap', async () => {
      const { bucket, storage } = setup();
      const r = await storage.put('a.txt', 'x'.repeat(11), { contentType: 'text/plain', maxBytes: 10 });
      expect(r.ok).toBe(false);
      expect(!r.ok && r.error).toMatchObject({ code: 'payload_too_large', status: 413, messageKey: 'storage.errors.too_large', params: { max: 10 } });
      expect(bucket.objects.size).toBe(0);
      expect((await storage.put('b.txt', 'x'.repeat(10), { contentType: 'text/plain', maxBytes: 10 })).ok).toBe(true);
    });

    it('stops reading an endless stream as soon as it passes the cap, and cancels it', async () => {
      const { bucket, storage } = setup();
      const s = chunked(1_000_000, 1024);
      const r = await storage.put('big.txt', s.stream, { contentType: 'text/plain', maxBytes: 4096 });
      expect(!r.ok && r.error.code).toBe('payload_too_large');
      expect(s.pulled()).toBeLessThanOrEqual(6);
      expect(s.cancelled()).toBe(true);
      expect(bucket.calls).toEqual([]);
    });

    it('does not trust a declared length: a lying Request body is counted', async () => {
      const { storage } = setup();
      const req = new Request('https://x/upload', { method: 'POST', body: 'y'.repeat(5000), headers: { 'Content-Length': '10' } });
      const r = await storage.put('lie.txt', req.body as ReadableStream, { contentType: 'text/plain', maxBytes: 100 });
      expect(!r.ok && r.error.code).toBe('payload_too_large');
    });

    it('defaults to 10 MiB and caps any maxBytes at the hard limit', async () => {
      expect(DEFAULT_MAX_BYTES).toBe(10 * 1024 * 1024);
      const { storage } = setup();
      const s = chunked(11, 1024 * 1024);
      const r = await storage.put('d.txt', s.stream, { contentType: 'text/plain' });
      expect(!r.ok && r.error.params).toEqual({ max: DEFAULT_MAX_BYTES });
      const huge = await storage.put('e.txt', chunked(1, 0).stream, { contentType: 'text/plain', maxBytes: HARD_MAX_BYTES * 10 });
      expect(huge.ok).toBe(true);
      const over = await storage.put('f.txt', 'xx', { contentType: 'text/plain', maxBytes: 1 });
      expect(!over.ok && over.error.params).toEqual({ max: 1 });
    });

    it('a nonsense maxBytes is a developer error', async () => {
      const { storage } = setup();
      for (const maxBytes of [0, -1, 1.5, Number.NaN]) {
        await expect(storage.put('a.txt', 'x', { contentType: 'text/plain', maxBytes })).rejects.toBeInstanceOf(AppError);
      }
    });
  });

  describe('MIME allowlist + magic bytes (spoofed MIME)', () => {
    it('refuses a type outside accept before reading the body', async () => {
      const { bucket, storage } = setup();
      const s = chunked(1, 4, PNG);
      const r = await storage.put('a.png', s.stream, { contentType: 'image/png', accept: ['application/pdf'] });
      expect(!r.ok && r.error).toMatchObject({ code: 'validation_failed', messageKey: 'storage.errors.type_not_allowed', errors: { file: ['storage.errors.type_not_allowed'] } });
      expect(s.pulled()).toBe(0);
      expect(bucket.calls).toEqual([]);
    });

    it('refuses a malformed declared type', async () => {
      const { storage } = setup();
      const r = await storage.put('a', 'x', { contentType: 'nonsense' });
      expect(!r.ok && r.error.messageKey).toBe('storage.errors.type_not_allowed');
    });

    it('refuses HTML declared as image/png', async () => {
      const { bucket, storage } = setup();
      const r = await storage.put('a.png', '<html><script>alert(document.cookie)</script>', { contentType: 'image/png', accept: ['image/png'] });
      expect(!r.ok && r.error.messageKey).toBe('storage.errors.content_mismatch');
      expect(bucket.objects.size).toBe(0);
    });

    it('refuses SVG smuggled as text/plain', async () => {
      const { storage } = setup();
      const r = await storage.put('a.txt', '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', { contentType: 'text/plain' });
      expect(!r.ok && r.error.messageKey).toBe('storage.errors.content_mismatch');
    });

    it('SVG is refused by default and with image/*; allowed only when named', async () => {
      const { storage } = setup();
      const svg = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
      expect((await storage.put('a.svg', svg, { contentType: 'image/svg+xml' })).ok).toBe(false);
      expect((await storage.put('a.svg', svg, { contentType: 'image/svg+xml', accept: ['image/*'] })).ok).toBe(false);
      expect((await storage.put('a.svg', svg, { contentType: 'image/svg+xml', accept: ['image/svg+xml'] })).ok).toBe(true);
    });

    it('HTML is never in the default allowlist', async () => {
      const { storage } = setup();
      const r = await storage.put('a.html', '<p>hi</p>', { contentType: 'text/html' });
      expect(!r.ok && r.error.messageKey).toBe('storage.errors.type_not_allowed');
    });
  });
});

describe('get / delete', () => {
  it('reads and deletes by validated key', async () => {
    const { bucket, storage } = setup();
    await storage.put('users/1/a.txt', 'hello', { contentType: 'text/plain' });
    const obj = await storage.get('users/1/a.txt');
    expect(await obj?.text()).toBe('hello');
    expect(await storage.get('users/1/none.txt')).toBeNull();
    await storage.delete('users/1/a.txt');
    expect(bucket.objects.size).toBe(0);
  });

  it.each(['../users/2/a.txt', 'users/1/../2/a.txt', '/users/2/a.txt', 'users\\2', 'a\nb', '%2e%2e/a'])('refuses %j (T-ST-1)', async (key) => {
    const { bucket, storage } = setup();
    await expect(storage.get(key)).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(storage.delete(key)).rejects.toMatchObject({ code: 'validation_failed' });
    expect(bucket.calls).toEqual([]);
  });
});

describe('list', () => {
  it('lists a scoped prefix', async () => {
    const { storage } = setup();
    await storage.put('users/1/a.txt', 'a', { contentType: 'text/plain' });
    await storage.put('users/1/b.png', PNG.buffer, { contentType: 'image/png' });
    await storage.put('users/2/c.txt', 'c', { contentType: 'text/plain' });
    const files = await storage.list('users/1/');
    expect(files.map((f) => [f.key, f.contentType, f.size])).toEqual([
      ['users/1/a.txt', 'text/plain', 1],
      ['users/1/b.png', 'image/png', PNG.byteLength],
    ]);
    expect((await storage.list('users/1/', 1)).length).toBe(1);
    expect((await storage.list('users/1/', 0)).length).toBe(1);
    expect((await storage.list('users/1/', Number.NaN)).length).toBe(2);
  });

  it('defaults the content type of foreign objects', async () => {
    const { bucket, storage } = setup();
    await bucket.put('users/9/raw', 'x');
    expect((await storage.list('users/9/'))[0]?.contentType).toBe('application/octet-stream');
  });

  it('refuses the empty prefix that would list every user (T-ST-4)', async () => {
    const { bucket, storage } = setup();
    for (const p of ['', '/', '../', 'users/../']) {
      await expect(storage.list(p)).rejects.toMatchObject({ code: 'validation_failed', messageKey: 'storage.errors.invalid_prefix' });
    }
    expect(bucket.calls).toEqual([]);
  });

  it('AUD-08: list("users/1") is refused, so it can never return users/10/…', async () => {
    const { bucket, storage } = setup();
    await storage.put('users/10/x.txt', 'x', { contentType: 'text/plain' });
    await expect(storage.list('users/1')).rejects.toMatchObject({ messageKey: 'storage.errors.invalid_prefix' });
    expect(await storage.list('users/1/')).toEqual([]);
    expect(bucket.calls.filter((c) => c.startsWith('list'))).toEqual(['list users/1/']);
  });
});
