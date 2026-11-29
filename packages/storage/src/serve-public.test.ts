import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import { DEFAULT_PUBLIC_CACHE, createStorage, servePublic, storageMessages } from './index.js';
import { memoryR2 } from './memory-r2.test-helper.js';

const SECRET = 'Zx81kQp3Lm7Vt2Rn9Bw4Hy6Jc0Fd5Gs8Ea1Uo3Ki7Ml2';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

async function setup() {
  const bucket = memoryR2();
  const storage = createStorage(bucket, SECRET);
  await bucket.put('listings/7/photo.png', PNG, { httpMetadata: { contentType: 'image/png' } });
  await bucket.put('listings/7/page.html', '<script>alert(1)</script>', { httpMetadata: { contentType: 'text/html' } });
  await bucket.put('listings/7/plan.svg', '<svg onload="x()"/>', { httpMetadata: { contentType: 'image/svg+xml' } });
  return { bucket, storage };
}

const get = (headers: Record<string, string> = {}, method = 'GET') => new Request('https://app.test/p', { method, headers });

async function errorOf(p: Promise<unknown>): Promise<AppError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e;
    throw e;
  }
  throw new Error('expected an AppError');
}

describe('servePublic', () => {
  it('serves an image inline, publicly cacheable, with the safe headers', async () => {
    const { storage } = await setup();
    const res = await servePublic(get(), storage, 'listings/7/photo.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toBe(DEFAULT_PUBLIC_CACHE);
    expect(res.headers.get('Content-Disposition')).toMatch(/^inline; filename="photo.png"/);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(res.headers.get('ETag')).toBe('"e-12"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it('never serves markup inline: HTML and SVG go as attachment, not as their type', async () => {
    const { storage } = await setup();
    const html = await servePublic(get(), storage, 'listings/7/page.html');
    expect(html.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(html.headers.get('Content-Disposition')).toMatch(/^attachment/);
    const svg = await servePublic(get(), storage, 'listings/7/plan.svg');
    expect(svg.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(svg.headers.get('Content-Disposition')).toMatch(/^attachment/);
  });

  it('takes a custom cache, download and crossOrigin', async () => {
    const { storage } = await setup();
    const res = await servePublic(get(), storage, 'listings/7/photo.png', { cache: 'public, max-age=86400, immutable', download: true, crossOrigin: true });
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400, immutable');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment/);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
  });

  it('refuses a Cache-Control that is not public or carries a line break', async () => {
    const { storage } = await setup();
    for (const cache of ['private, max-age=60', 'no-store', 'public\r\nSet-Cookie: x=1', 'publicity']) {
      const e = await errorOf(servePublic(get(), storage, 'listings/7/photo.png', { cache }));
      expect(e.message).toBe('storage.errors.public_cache_invalid');
    }
  });

  it('answers 304 to a matching If-None-Match (strong, weak, list, *) and 200 otherwise', async () => {
    const { storage } = await setup();
    for (const tag of ['"e-12"', 'W/"e-12"', '"other", "e-12"', '*']) {
      const res = await servePublic(get({ 'If-None-Match': tag }), storage, 'listings/7/photo.png');
      expect(res.status).toBe(304);
      expect(res.headers.get('ETag')).toBe('"e-12"');
      expect(res.headers.get('Cache-Control')).toBe(DEFAULT_PUBLIC_CACHE);
      expect(await res.text()).toBe('');
    }
    expect((await servePublic(get({ 'If-None-Match': '"stale"' }), storage, 'listings/7/photo.png')).status).toBe(200);
  });

  it('HEAD has headers and no body; other methods get 405', async () => {
    const { storage } = await setup();
    const head = await servePublic(get({}, 'HEAD'), storage, 'listings/7/photo.png');
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe('12');
    expect(await head.text()).toBe('');
    const post = await servePublic(get({}, 'POST'), storage, 'listings/7/photo.png');
    expect(post.status).toBe(405);
    expect(post.headers.get('Allow')).toBe('GET, HEAD');
  });

  it('a missing object or an invalid key is not_found, and the bucket is never asked for a traversal', async () => {
    const { storage, bucket } = await setup();
    expect((await errorOf(servePublic(get(), storage, 'listings/7/none.png'))).code).toBe('not_found');
    for (const key of ['../secret', 'listings/../x', '/abs', 'a\\b', '']) {
      bucket.calls.length = 0;
      expect((await errorOf(servePublic(get(), storage, key))).code).toBe('not_found');
      expect(bucket.calls).toEqual([]);
    }
  });

  it('has its message in es and en', () => {
    expect(storageMessages.es['storage.errors.public_cache_invalid']).toBeTruthy();
    expect(storageMessages.en['storage.errors.public_cache_invalid']).toBeTruthy();
  });
});
