import { describe, expect, it } from 'vitest';
import { createApplication, type Application } from '@solobrand/core';
import {
  MAX_TTL_SECONDS,
  contentDisposition,
  createStorageWith,
  serveSigned,
  signUrl,
  signedFileHandler,
  storageMessages,
  storageProvider,
  storageToken,
  verifySignedUrl,
  isR2Bucket,
} from './index.js';
import { memoryR2 } from './memory-r2.test-helper.js';

const SECRET = 'q8Vn2-Lz_0aR7tKx3mWp9cYb4HsJ6dEf1gUiOkNlZrT';
const OTHER = 'Zp3xT9-wQe_7LmVb2Ns8KdRa5YhGj4UcFo6IiE1tXyW';
const T0 = Date.parse('2026-11-28T12:00:00Z');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

async function setup(now = () => T0) {
  const bucket = memoryR2();
  const storage = createStorageWith(bucket, SECRET, { now });
  await storage.put('users/1/a.png', PNG.buffer, { contentType: 'image/png' });
  await storage.put('users/1/notes.txt', 'hello', { contentType: 'text/plain' });
  await storage.put('users/1/x.svg', '<svg/>', { contentType: 'image/svg+xml', accept: ['image/svg+xml'] });
  return { bucket, storage };
}

const at = (url: string) => new Request(new URL(url, 'https://app.example.com'));
const forbiddenWith = (messageKey: string) => expect.objectContaining({ code: 'forbidden', status: 403, messageKey });

describe('signedUrl', () => {
  it('builds a path under /files/ with expiry and signature', async () => {
    const { storage } = await setup();
    const url = await storage.signedUrl('users/1/a.png', 60);
    expect(url).toMatch(/^\/files\/users\/1\/a\.png\?expires=\d+&signature=[A-Za-z0-9_-]{43}$/);
    expect(new URL(url, 'https://x').searchParams.get('expires')).toBe(String(T0 / 1000 + 60));
  });

  it('honours basePath and origin, and encodes the key', async () => {
    const url = await signUrl(SECRET, 'users/1/año #1.txt', 60, { basePath: '/api/files/', origin: 'https://app.example.com/', now: () => T0 });
    expect(url.startsWith('https://app.example.com/api/files/users/1/a%C3%B1o%20%231.txt?')).toBe(true);
    const v = await verifySignedUrl(url, SECRET, { basePath: '/api/files/', now: () => T0 });
    expect(v).toEqual({ ok: true, value: 'users/1/año #1.txt' });
  });

  it('refuses a bad key, TTL or basePath', async () => {
    const { storage } = await setup();
    await expect(storage.signedUrl('../x', 60)).rejects.toMatchObject({ code: 'validation_failed' });
    for (const ttl of [0, -5, 1.5, Number.NaN, MAX_TTL_SECONDS + 1]) {
      await expect(storage.signedUrl('users/1/a.png', ttl)).rejects.toMatchObject({ messageKey: 'storage.errors.invalid_ttl' });
    }
    await expect(signUrl(SECRET, 'a', 60, { basePath: 'files' })).rejects.toMatchObject({ messageKey: 'storage.errors.invalid_base_path' });
    await expect(signUrl(SECRET, 'a', 60, { basePath: '/fi les/' })).rejects.toMatchObject({ messageKey: 'storage.errors.invalid_base_path' });
    expect(await storage.signedUrl('users/1/a.png', MAX_TTL_SECONDS)).toContain('expires=');
  });

  it('uses Date.now() by default', async () => {
    const url = await signUrl(SECRET, 'a', 60);
    expect((await verifySignedUrl(url, SECRET)).ok).toBe(true);
  });
});

describe('verifySignedUrl (T-ST-2)', () => {
  const opts = { now: () => T0 };
  const sign = (key = 'users/1/a.png', ttl = 60) => signUrl(SECRET, key, ttl, opts);

  it('accepts its own link', async () => {
    expect(await verifySignedUrl(await sign(), SECRET, opts)).toEqual({ ok: true, value: 'users/1/a.png' });
  });

  it('refuses a link signed with another secret', async () => {
    const url = await signUrl(OTHER, 'users/1/a.png', 60, opts);
    expect(await verifySignedUrl(url, SECRET, opts)).toEqual({ ok: false, error: forbiddenWith('storage.errors.invalid_signature') });
  });

  it('refuses a tampered key (another user’s file)', async () => {
    const url = (await sign()).replace('users/1/', 'users/2/');
    expect((await verifySignedUrl(url, SECRET, opts)).ok).toBe(false);
  });

  it('refuses a tampered expiry', async () => {
    const url = await sign();
    const u = new URL(url, 'https://x');
    u.searchParams.set('expires', String(Number(u.searchParams.get('expires')) + 3600));
    expect(await verifySignedUrl(u, SECRET, opts)).toEqual({ ok: false, error: forbiddenWith('storage.errors.invalid_signature') });
  });

  it('refuses a tampered signature, bit by bit', async () => {
    const url = await sign();
    const u = new URL(url, 'https://x');
    const sig = u.searchParams.get('signature') as string;
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    u.searchParams.set('signature', flipped);
    expect((await verifySignedUrl(u, SECRET, opts)).ok).toBe(false);
    for (const s of ['', 'abc', sig + 'A', sig.slice(0, -1) + '=', sig.replace(/./, '+')]) {
      u.searchParams.set('signature', s);
      expect((await verifySignedUrl(u, SECRET, opts)).ok).toBe(false);
    }
  });

  it('refuses missing, duplicated or non-numeric parameters', async () => {
    const url = await sign();
    const u = new URL(url, 'https://x');
    const variants = [
      url.replace(/&signature=[^&]+/, ''),
      url.replace(/expires=\d+&/, ''),
      `${url}&signature=${u.searchParams.get('signature')}`,
      `${url}&expires=1`,
      url.replace(/expires=(\d+)/, 'expires=0$1'),
      url.replace(/expires=(\d+)/, 'expires=$1.0'),
      url.replace(/expires=(\d+)/, 'expires=-$1'),
    ];
    for (const v of variants) expect((await verifySignedUrl(v, SECRET, opts)).ok).toBe(false);
  });

  it('refuses a path outside basePath or a traversal path', async () => {
    const url = await sign();
    expect((await verifySignedUrl(url.replace('/files/', '/other/'), SECRET, opts)).ok).toBe(false);
    // The URL parser resolves %2e%2e itself: the path then names another key, whose signature fails.
    expect((await verifySignedUrl(url.replace('/files/users/1/', '/files/users/1/%2e%2e/2/'), SECRET, opts)).ok).toBe(false);
    // An encoded slash survives the parser; the decoded key holds "..", refused before any HMAC.
    expect((await verifySignedUrl(url.replace('/files/users/1/a.png', '/files/users/1/..%2F2%2Fa.png'), SECRET, opts)).ok).toBe(false);
    expect((await verifySignedUrl(url.replace('/files/users/1/a.png', '/files/users%5C1%5Ca.png'), SECRET, opts)).ok).toBe(false);
  });

  it('refuses an expired link, and only after the signature checks', async () => {
    const url = await sign('users/1/a.png', 60);
    expect((await verifySignedUrl(url, SECRET, { now: () => T0 + 59_000 })).ok).toBe(true);
    expect(await verifySignedUrl(url, SECRET, { now: () => T0 + 60_000 })).toEqual({ ok: false, error: forbiddenWith('storage.errors.link_expired') });
    // A forged link to the past is "invalid", not "expired": no oracle.
    const forged = await signUrl(OTHER, 'users/1/a.png', 60, opts);
    expect(await verifySignedUrl(forged, SECRET, { now: () => T0 + 3_600_000 })).toEqual({ ok: false, error: forbiddenWith('storage.errors.invalid_signature') });
  });

  it('refuses a link that lives longer than the cap', async () => {
    const url = await signUrl(SECRET, 'a', MAX_TTL_SECONDS, { now: () => T0 + 10_000 });
    expect((await verifySignedUrl(url, SECRET, opts)).ok).toBe(false);
  });

  it('compares in constant time (WebCrypto verify, never ===)', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    // fileURLToPath, not URL.pathname: on Windows the pathname is `/D:/…` and resolves to `D:\D:\…`.
    const src = readFileSync(fileURLToPath(new URL('./signing.ts', import.meta.url)), 'utf8');
    expect(src).toContain("crypto.subtle.verify('HMAC'");
    expect(src).not.toMatch(/signature\s*[!=]==|[!=]==\s*signature|expected\s*[!=]==/);
  });
});

describe('serveSigned (T-ST-2, T-ST-3)', () => {
  it('serves an image inline with nosniff, sandbox CSP and no-store', async () => {
    const { storage } = await setup();
    const res = await serveSigned(at(await storage.signedUrl('users/1/a.png', 60)), storage, SECRET, { now: () => T0 });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Content-Disposition')).toBe(`inline; filename="a.png"; filename*=UTF-8''a.png`);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(res.headers.get('Content-Length')).toBe(String(PNG.byteLength));
    expect(res.headers.get('ETag')).toBeTruthy();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
  });

  it('never serves SVG/HTML inline: attachment + octet-stream', async () => {
    const { storage } = await setup();
    const res = await serveSigned(at(await storage.signedUrl('users/1/x.svg', 60)), storage, SECRET, { now: () => T0 });
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('serves text as attachment, text/plain', async () => {
    const { storage } = await setup();
    const res = await serveSigned(at(await storage.signedUrl('users/1/notes.txt', 60)), storage, SECRET, { now: () => T0 });
    expect(res.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect(await res.text()).toBe('hello');
  });

  it('download: true forces attachment, even for images', async () => {
    const { storage } = await setup();
    const res = await serveSigned(at(await storage.signedUrl('users/1/a.png', 60)), storage, SECRET, { now: () => T0, download: true });
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment;/);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
  });

  it('objects without a content type are octet-stream attachments', async () => {
    const { bucket, storage } = await setup();
    await bucket.put('users/1/raw', '<html>');
    const res = await serveSigned(at(await storage.signedUrl('users/1/raw', 60)), storage, SECRET, { now: () => T0 });
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
  });

  it('HEAD answers headers only', async () => {
    const { storage } = await setup();
    const url = new URL(await storage.signedUrl('users/1/a.png', 60), 'https://x');
    const res = await serveSigned(new Request(url, { method: 'HEAD' }), storage, SECRET, { now: () => T0 });
    expect(res.status).toBe(200);
    expect(res.body).toBeNull();
  });

  it('other methods get 405', async () => {
    const { storage } = await setup();
    const url = new URL(await storage.signedUrl('users/1/a.png', 60), 'https://x');
    const res = await serveSigned(new Request(url, { method: 'DELETE' }), storage, SECRET, { now: () => T0 });
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('GET, HEAD');
  });

  it('throws forbidden for tampered, foreign-secret and expired links', async () => {
    const { storage } = await setup();
    const url = await storage.signedUrl('users/1/a.png', 60);
    await expect(serveSigned(at(url.replace('a.png', 'notes.txt')), storage, SECRET, { now: () => T0 })).rejects.toEqual(forbiddenWith('storage.errors.invalid_signature'));
    await expect(serveSigned(at(url), storage, OTHER, { now: () => T0 })).rejects.toEqual(forbiddenWith('storage.errors.invalid_signature'));
    await expect(serveSigned(at(url), storage, SECRET, { now: () => T0 + 61_000 })).rejects.toEqual(forbiddenWith('storage.errors.link_expired'));
  });

  it('throws not_found when the object was deleted', async () => {
    const { storage } = await setup();
    const url = await storage.signedUrl('users/1/a.png', 60);
    await storage.delete('users/1/a.png');
    await expect(serveSigned(at(url), storage, SECRET, { now: () => T0 })).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });
});

describe('contentDisposition', () => {
  it('escapes quotes, semicolons and non-ASCII', () => {
    expect(contentDisposition('attachment', 'users/1/a"b;c\\d.txt')).toBe(`attachment; filename="a_b_c_d.txt"; filename*=UTF-8''a%22b%3Bc%5Cd.txt`);
    expect(contentDisposition('attachment', "año (1)'*.pdf")).toBe(`attachment; filename="a_o (1)'*.pdf"; filename*=UTF-8''a%C3%B1o%20%281%29%27%2A.pdf`);
  });
});

describe('storageProvider', () => {
  const appWith = (env: Record<string, unknown>, options?: Parameters<typeof storageProvider>[0]): Application => {
    const app = createApplication({ env, sections: [] });
    app.register(storageProvider(options));
    return app;
  };

  it('binds storageToken from env.FILES and env.APP_KEY, lazily', async () => {
    const bucket = memoryR2();
    const app = appWith({ FILES: bucket, APP_KEY: SECRET });
    await app.boot();
    expect(bucket.calls).toEqual([]);
    const storage = app.make(storageToken);
    expect(app.make(storageToken)).toBe(storage);
    expect((await storage.put('users/1/a.txt', 'x', { contentType: 'text/plain' })).ok).toBe(true);
  });

  it('adds its messages in es and en', async () => {
    const app = appWith({ FILES: memoryR2(), APP_KEY: SECRET });
    await app.boot();
    expect(app.i18n.withLocale('es').t('storage.errors.link_expired')).toBe(storageMessages.es['storage.errors.link_expired']);
    expect(app.i18n.withLocale('en').t('storage.errors.link_expired')).toBe('This link has expired.');
    expect(Object.keys(storageMessages.es).sort()).toEqual(Object.keys(storageMessages.en).sort());
  });

  it('refuses a missing bucket or a weak APP_KEY when first made', async () => {
    const noBucket = appWith({ APP_KEY: SECRET });
    await noBucket.boot();
    expect(() => noBucket.make(storageToken)).toThrow(expect.objectContaining({ messageKey: 'storage.errors.binding_missing' }));
    for (const key of [undefined, 'short', 'change-me-to-32-or-more-random-characters']) {
      const app = appWith({ FILES: memoryR2(), APP_KEY: key });
      await app.boot();
      expect(() => app.make(storageToken)).toThrow(expect.objectContaining({ messageKey: 'storage.errors.app_key_missing' }));
    }
  });

  it('takes other binding names and signing options', async () => {
    const app = appWith({ UPLOADS: memoryR2(), SIGNING: SECRET }, { binding: 'UPLOADS', secretBinding: 'SIGNING', basePath: '/dl/' });
    await app.boot();
    expect(await app.make(storageToken).signedUrl('a', 60)).toMatch(/^\/dl\/a\?/);
  });

  it('isR2Bucket checks the methods', () => {
    expect(isR2Bucket(memoryR2())).toBe(true);
    expect(isR2Bucket({ put() {}, head() {} })).toBe(false);
    expect(isR2Bucket(null)).toBe(false);
    expect(isR2Bucket('FILES')).toBe(false);
  });
});

describe('signedFileHandler', () => {
  it('serves through the container with env.APP_KEY', async () => {
    const app = createApplication({ env: { FILES: memoryR2(), APP_KEY: SECRET }, sections: [] });
    app.register(storageProvider());
    await app.boot();
    const storage = app.make(storageToken);
    await storage.put('users/1/a.png', PNG.buffer, { contentType: 'image/png' });
    const handler = signedFileHandler();
    const res = await handler({ request: at(await storage.signedUrl('users/1/a.png', 60)), app });
    expect(res.status).toBe(200);
    await expect(handler({ request: at('/files/users/1/a.png?expires=1&signature=x'), app })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('refuses when the secret is not configured', async () => {
    const app = createApplication({ env: {}, sections: [] });
    await expect(signedFileHandler()({ request: at('/files/a'), app })).rejects.toMatchObject({ messageKey: 'storage.errors.app_key_missing' });
  });
});
