/** 0.2.9 (SB·6): a bucket serves to anyone only under the app's declared public prefixes; private files go out by servePrivate. */
import { AppError } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import { createStorageWith, oddKey, publicPrefixes, servePrivate, servePublic } from './index.js';
import { memoryR2 } from './memory-r2.test-helper.js';

const SECRET = 'Zx81kQp3Lm7Vt2Rn9Bw4Hy6Jc0Fd5Gs8Ea1Uo3Ki7Ml2';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const get = (method = 'GET') => new Request('https://app.test/p', { method });

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return e.code;
    throw e;
  }
  return 'served';
}

async function bucket() {
  const b = memoryR2();
  await b.put('site/logo.png', PNG, { httpMetadata: { contentType: 'image/png' } });
  await b.put('dossiers/7/deed.pdf', '%PDF-1.4 private', { httpMetadata: { contentType: 'application/pdf' } });
  await b.put('dossiers/7/page.html', '<script>alert(1)</script>', { httpMetadata: { contentType: 'text/html' } });
  await b.put('dossiers/7/plan.svg', '<svg onload="x()"/>', { httpMetadata: { contentType: 'image/svg+xml' } });
  return b;
}

describe('storage.public: servePublic only under the declared prefixes', () => {
  it('serves a key under a public prefix and answers 404 for any other, even one that exists', async () => {
    const storage = createStorageWith(await bucket(), SECRET, { public: ['site/'] });
    expect(storage.isPublic?.('site/logo.png')).toBe(true);
    expect((await servePublic(get(), storage, 'site/logo.png')).status).toBe(200);
    expect(await code(servePublic(get(), storage, 'dossiers/7/deed.pdf'))).toBe('not_found');
    // An empty list: nothing is public.
    const none = createStorageWith(await bucket(), SECRET, { public: [] });
    expect(await code(servePublic(get(), none, 'site/logo.png'))).toBe('not_found');
  });

  it('an odd key is never public, whatever the list says', async () => {
    const storage = createStorageWith(await bucket(), SECRET, { public: ['site/'] });
    for (const key of ['site/../dossiers/7/deed.pdf', 'site//logo.png', 'site\\\\logo.png', 'site/%2e%2e/x', 'site/a\u0000b', '/site/logo.png', '']) {
      expect(oddKey(key), key).toBe(true);
      expect(storage.isPublic?.(key), key).toBe(false);
      expect(await code(servePublic(get(), storage, key)), key).toBe('not_found');
    }
    // Without a list (an app from before 0.2.9) an odd key is refused too.
    const legacy = createStorageWith(await bucket(), SECRET);
    expect(legacy.isPublic).toBeUndefined();
    expect(await code(servePublic(get(), legacy, 'site/../dossiers/7/deed.pdf'))).toBe('not_found');
  });

  it('a prefix must end in / and be plain: a bad one is a boot error', () => {
    for (const bad of ['site', '/site/', 'a/../b/', 'a//b/', 'a%2f/', '/']) expect(() => publicPrefixes([bad]), bad).toThrow(AppError);
    expect(publicPrefixes(['site/', 'variants/media/'])).toEqual(['site/', 'variants/media/']);
  });
});

describe('servePrivate', () => {
  it('always a download, never cached, sandboxed; HTML and SVG as octet-stream; the name sanitized', async () => {
    const storage = createStorageWith(await bucket(), SECRET, { public: ['site/'] });
    const pdf = await servePrivate(get(), storage, 'dossiers/7/deed.pdf', { filename: 'escritura "final"\r\nX-Evil: 1.pdf' });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('Content-Type')).toBe('application/pdf');
    expect(pdf.headers.get('Cache-Control')).toBe('private, no-store');
    expect(pdf.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(pdf.headers.get('Content-Security-Policy')).toBe("sandbox; default-src 'none'");
    const disposition = pdf.headers.get('Content-Disposition') ?? '';
    expect(disposition.startsWith('attachment; filename="')).toBe(true);
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(disposition).toContain("filename*=UTF-8''escritura__final___X-Evil__1.pdf");
    for (const key of ['dossiers/7/page.html', 'dossiers/7/plan.svg']) expect((await servePrivate(get(), storage, key)).headers.get('Content-Type'), key).toBe('application/octet-stream');
    expect((await servePrivate(get('HEAD'), storage, 'dossiers/7/deed.pdf')).status).toBe(200);
    expect((await servePrivate(get('POST'), storage, 'dossiers/7/deed.pdf')).status).toBe(405);
    expect(await code(servePrivate(get(), storage, 'dossiers/7/missing.pdf'))).toBe('not_found');
    expect(await code(servePrivate(get(), storage, 'dossiers/../site/logo.png'))).toBe('not_found');
  });
});
