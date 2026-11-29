/**
 * #18: AVIF and web video. Magic bytes for AVIF/MP4/WebM, served inline with their real
 * type, `Range` answered with 206 (Safari plays no `<video>` without it), and a streamed
 * put past the 25 MiB in-memory cap, up to STREAM_MAX_BYTES, without holding the file.
 */
import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import {
  HARD_MAX_BYTES,
  INLINE_TYPES,
  STREAM_MAX_BYTES,
  checkContent,
  createStorage,
  createStorageWith,
  parseRange,
  servePublic,
  serveSigned,
  sniff,
  storageMessages,
} from './index.js';
import { memoryR2 } from './memory-r2.test-helper.js';

const SECRET = 'Zx81kQp3Lm7Vt2Rn9Bw4Hy6Jc0Fd5Gs8Ea1Uo3Ki7Ml2';
const MIB = 1024 * 1024;

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
/** An ISO-BMFF `ftyp` box: size, `ftyp`, major brand, minor version, compatible brands. */
const ftyp = (major: string, ...compatible: string[]): Uint8Array => {
  const size = 16 + 4 * compatible.length;
  return new Uint8Array([0, 0, 0, size, ...ascii('ftyp'), ...ascii(major), 0, 0, 0, 0, ...compatible.flatMap(ascii), 0, 0, 0, 8, ...ascii('mdat')]);
};
const AVIF = ftyp('avif', 'mif1', 'miaf');
const AVIF_IN_MIF1 = ftyp('mif1', 'avif', 'miaf');
const HEIC = ftyp('heic', 'mif1');
const MP4 = ftyp('isom', 'iso2', 'avc1', 'mp41');
const MOV_LIKE_HEIF = ftyp('mp42', 'heic');
// EBML header with DocType "webm" (42 82, size 0x84, then the name).
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84, ...ascii('webm'), 0x42, 0x87, 0x81, 0x04]);
const MKV = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0xa3, 0x42, 0x82, 0x88, ...ascii('matroska')]);

describe('magic bytes for AVIF, MP4 and WebM', () => {
  it('recognises each one by its own signature', () => {
    expect(sniff(AVIF)).toBe('image/avif');
    expect(sniff(AVIF_IN_MIF1)).toBe('image/avif');
    expect(sniff(MP4)).toBe('video/mp4');
    expect(sniff(WEBM)).toBe('video/webm');
  });

  it('does not take a HEIF still, a Matroska file or random bytes for them', () => {
    expect(sniff(HEIC)).toBeNull();
    expect(sniff(MOV_LIKE_HEIF)).toBeNull();
    expect(sniff(MKV)).toBeNull();
    expect(sniff(new Uint8Array(64).fill(7))).toBeNull();
  });

  it('a declared AVIF/MP4/WebM must carry its signature (before #18 any binary passed)', () => {
    expect(checkContent('image/avif', AVIF)).toBe('ok');
    expect(checkContent('video/mp4', MP4)).toBe('ok');
    expect(checkContent('video/webm', WEBM)).toBe('ok');
    expect(checkContent('video/mp4', new Uint8Array(64).fill(7))).toBe('mismatch');
    expect(checkContent('video/webm', MP4)).toBe('mismatch');
    expect(checkContent('image/avif', HEIC)).toBe('mismatch');
  });
});

async function stored(key: string, bytes: Uint8Array, type: string) {
  const bucket = memoryR2();
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  return { bucket, storage: createStorage(bucket, SECRET) };
}

const get = (headers: Record<string, string> = {}, method = 'GET') => new Request('https://app.test/v', { method, headers });

const body = async (r: Response): Promise<Uint8Array> => new Uint8Array(await r.arrayBuffer());

describe('servePublic: inline with the real type, and Range', () => {
  const video = new Uint8Array([...MP4, ...Array.from({ length: 1000 }, (_, i) => i % 251)]);

  it('serves AVIF, MP4 and WebM inline with their own Content-Type', async () => {
    for (const [type, bytes] of [['image/avif', AVIF], ['video/mp4', MP4], ['video/webm', WEBM]] as const) {
      expect(INLINE_TYPES).toContain(type);
      const { storage } = await stored('m/file', bytes, type);
      const res = await servePublic(get(), storage, 'm/file');
      expect(res.headers.get('Content-Type')).toBe(type);
      expect(res.headers.get('Content-Disposition')).toMatch(/^inline;/);
      expect(res.headers.get('Accept-Ranges')).toBe('bytes');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  });

  it('answers bytes=a-b with 206, Content-Range and only those bytes, read from R2 as a range', async () => {
    const { storage, bucket } = await stored('m/v.mp4', video, 'video/mp4');
    const res = await servePublic(get({ Range: 'bytes=10-19' }), storage, 'm/v.mp4');
    expect(res.status).toBe(206);
    expect(res.headers.get('Content-Range')).toBe(`bytes 10-19/${video.byteLength}`);
    expect(res.headers.get('Content-Length')).toBe('10');
    expect(await body(res)).toEqual(video.subarray(10, 20));
    expect(bucket.calls).toContain('get m/v.mp4 {"offset":10,"length":10}');
  });

  it('answers an open range and a suffix range', async () => {
    const { storage } = await stored('m/v.mp4', video, 'video/mp4');
    const open = await servePublic(get({ Range: 'bytes=1000-' }), storage, 'm/v.mp4');
    expect(open.status).toBe(206);
    expect(open.headers.get('Content-Range')).toBe(`bytes 1000-${video.byteLength - 1}/${video.byteLength}`);
    expect(await body(open)).toEqual(video.subarray(1000));
    const tail = await servePublic(get({ Range: 'bytes=-5' }), storage, 'm/v.mp4');
    expect(tail.headers.get('Content-Range')).toBe(`bytes ${video.byteLength - 5}-${video.byteLength - 1}/${video.byteLength}`);
    expect(await body(tail)).toEqual(video.subarray(video.byteLength - 5));
    // Safari's first probe.
    const probe = await servePublic(get({ Range: 'bytes=0-1' }), storage, 'm/v.mp4');
    expect([probe.status, probe.headers.get('Content-Length')]).toEqual([206, '2']);
  });

  it('clamps an end past the file and answers 416 for a start past it', async () => {
    const { storage } = await stored('m/v.mp4', video, 'video/mp4');
    const clamped = await servePublic(get({ Range: `bytes=1010-99999` }), storage, 'm/v.mp4');
    expect(clamped.headers.get('Content-Range')).toBe(`bytes 1010-${video.byteLength - 1}/${video.byteLength}`);
    const past = await servePublic(get({ Range: `bytes=${video.byteLength}-` }), storage, 'm/v.mp4');
    expect(past.status).toBe(416);
    expect(past.headers.get('Content-Range')).toBe(`bytes */${video.byteLength}`);
    expect(await past.text()).toBe('');
  });

  it('serves the whole file for several ranges, another unit, a malformed range or a stale If-Range', async () => {
    const { storage } = await stored('m/v.mp4', video, 'video/mp4');
    for (const range of ['bytes=0-1,5-9', 'items=0-1', 'bytes=9-2', 'bytes=x-']) {
      const res = await servePublic(get({ Range: range }), storage, 'm/v.mp4');
      expect([range, res.status]).toEqual([range, 200]);
      expect((await body(res)).byteLength).toBe(video.byteLength);
    }
    const stale = await servePublic(get({ Range: 'bytes=0-9', 'If-Range': '"old"' }), storage, 'm/v.mp4');
    expect(stale.status).toBe(200);
    const etag = (await servePublic(get(), storage, 'm/v.mp4')).headers.get('ETag') as string;
    expect((await servePublic(get({ Range: 'bytes=0-9', 'If-Range': etag }), storage, 'm/v.mp4')).status).toBe(206);
  });

  it('HEAD ignores Range and still says it accepts ranges', async () => {
    const { storage } = await stored('m/v.mp4', video, 'video/mp4');
    const res = await servePublic(get({ Range: 'bytes=0-9' }, 'HEAD'), storage, 'm/v.mp4');
    expect(res.status).toBe(200);
    expect(res.headers.get('Accept-Ranges')).toBe('bytes');
  });

  it('serveSigned answers Range the same way', async () => {
    const { storage } = await stored('m/v.mp4', video, 'video/mp4');
    const url = await storage.signedUrl('m/v.mp4', 60);
    const res = await serveSigned(new Request(`https://app.test${url}`, { headers: { Range: 'bytes=0-15' } }), storage, SECRET);
    expect(res.status).toBe(206);
    expect(await body(res)).toEqual(video.subarray(0, 16));
  });

  it('parseRange reads one range and nothing else', () => {
    expect(parseRange(null)).toBeNull();
    expect(parseRange('bytes=0-0')).toEqual({ offset: 0, length: 1 });
    expect(parseRange('bytes=7-')).toEqual({ offset: 7 });
    expect(parseRange('bytes=-3')).toEqual({ suffix: 3 });
    expect(parseRange('bytes=-0')).toBe('unsatisfiable');
    expect(parseRange('bytes=1-2, 4-5')).toBeNull();
  });
});

/** A stream of `size`-byte chunks after `first`, counting what was pulled. */
function videoStream(first: Uint8Array, chunks: number, size: number): { stream: ReadableStream<Uint8Array>; pulled: () => number } {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(c) {
        if (pulled > chunks) return c.close();
        c.enqueue(pulled === 0 ? first : new Uint8Array(size).fill(0x61));
        pulled++;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulled: () => pulled };
}

describe('a video past 25 MiB streams, with its length, up to STREAM_MAX_BYTES', () => {
  it('documents the caps', () => {
    expect(HARD_MAX_BYTES).toBe(25 * MIB);
    expect(STREAM_MAX_BYTES).toBe(100 * MIB);
  });

  it('a 30 MiB MP4 with its length is stored whole', async () => {
    const bucket = memoryR2();
    const storage = createStorage(bucket, SECRET);
    const length = MP4.byteLength + 30 * MIB;
    const { stream } = videoStream(MP4, 30, MIB);
    const r = await storage.put('v/tour.mp4', stream, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 50 * MIB, length });
    expect(r.ok && r.value.size).toBe(length);
    expect(bucket.objects.get('v/tour.mp4')?.bytes.byteLength).toBe(length);
  });

  it('streams into FixedLengthStream on Workers, never as one buffer', async () => {
    const bucket = memoryR2();
    const seen: unknown[] = [];
    const real = bucket.put.bind(bucket);
    (bucket as { put: unknown }).put = (key: string, value: unknown, o?: R2PutOptions) => (seen.push(value), real(key, value as ArrayBuffer, o));
    const lengths: number[] = [];
    (globalThis as { FixedLengthStream?: unknown }).FixedLengthStream = class extends TransformStream {
      constructor(n: number) {
        super();
        lengths.push(n);
      }
    };
    try {
      const length = MP4.byteLength + 26 * MIB;
      const r = await createStorage(bucket, SECRET).put('v/a.mp4', videoStream(MP4, 26, MIB).stream, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 30 * MIB, length });
      expect(r.ok).toBe(true);
      expect(lengths).toEqual([length]);
      expect(seen[0]).toBeInstanceOf(ReadableStream);
    } finally {
      delete (globalThis as { FixedLengthStream?: unknown }).FixedLengthStream;
    }
  });

  it('refuses, storing nothing, a stream that brings more or fewer bytes than its length', async () => {
    for (const [chunks, label] of [[31, 'more'], [29, 'fewer']] as const) {
      const bucket = memoryR2();
      const r = await createStorage(bucket, SECRET).put('v/x.mp4', videoStream(MP4, chunks, MIB).stream, {
        contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 50 * MIB, length: MP4.byteLength + 30 * MIB,
      });
      expect([label, !r.ok && r.error.messageKey]).toEqual([label, 'storage.errors.length_mismatch']);
      expect(bucket.objects.has('v/x.mp4')).toBe(false);
    }
    expect(storageMessages.es['storage.errors.length_mismatch']).toBeTruthy();
    expect(storageMessages.en['storage.errors.length_mismatch']).toBeTruthy();
  });

  it('checks the type on the head before sending anything', async () => {
    const bucket = memoryR2();
    const { stream, pulled } = videoStream(new Uint8Array(600).fill(7), 30, MIB);
    const r = await createStorage(bucket, SECRET).put('v/fake.mp4', stream, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 50 * MIB, length: 600 + 30 * MIB });
    expect(!r.ok && r.error.messageKey).toBe('storage.errors.content_mismatch');
    expect(pulled()).toBeLessThan(3);
    expect(bucket.calls.some((c) => c.startsWith('put'))).toBe(false);
  });

  it('never past maxBytes, never past STREAM_MAX_BYTES, and never past 25 MiB without a length', async () => {
    const storage = createStorage(memoryR2(), SECRET);
    const over = await storage.put('v/a.mp4', videoStream(MP4, 1, 1).stream, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 40 * MIB, length: 41 * MIB });
    expect(!over.ok && over.error.params).toEqual({ max: 40 * MIB });
    const huge = await storage.put('v/b.mp4', videoStream(MP4, 1, 1).stream, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 500 * MIB, length: 101 * MIB });
    expect(!huge.ok && huge.error.params).toEqual({ max: STREAM_MAX_BYTES });
    const noLength = await storage.put('v/c.mp4', videoStream(MP4, 26, MIB).stream, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 50 * MIB });
    expect(!noLength.ok && noLength.error.params).toEqual({ max: HARD_MAX_BYTES });
    const inMemory = await storage.put('v/d.mp4', new Uint8Array([...MP4, ...new Uint8Array(26 * MIB)]).buffer as ArrayBuffer, { contentType: 'video/mp4', accept: ['video/mp4'], maxBytes: 50 * MIB });
    expect(!inMemory.ok && inMemory.error.code).toBe('payload_too_large');
  });

  it('a nonsense length is a developer error', async () => {
    const storage = createStorageWith(memoryR2(), SECRET);
    for (const length of [-1, 1.5, Number.NaN]) {
      await expect(storage.put('v/a.mp4', videoStream(MP4, 1, 1).stream, { contentType: 'video/mp4', accept: ['video/mp4'], length })).rejects.toBeInstanceOf(AppError);
    }
  });
});
