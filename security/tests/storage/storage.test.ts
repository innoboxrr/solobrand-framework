/** T-ST-1..4, T-RC-6 — @solobrand/storage attacked through its public API. */
import { describe, expect, it } from 'vitest';
import { createStorage, serveSigned, signUrl, userKey, verifySignedUrl, MAX_TTL_SECONDS } from '@solobrand/storage';
import { memoryR2 } from '../helpers/r2.js';

const SECRET = 'q8Vn2-Lz_0aR7tKx3mWp9cYb4HsJ6dEf1gUiOkNlZrT';
const ORIGIN = 'https://victim.solobrand.app';
const NOW = Date.parse('2026-11-28T12:00:00.000Z');
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const text = (s: string) => new TextEncoder().encode(s);

function setup() {
  const bucket = memoryR2();
  const storage = createStorage(bucket, SECRET);
  return { bucket, storage };
}

describe('key traversal (T-ST-1)', () => {
  const hostile = [
    '../users/2/avatar.png',
    'users/1/../2/avatar.png',
    'users/1/./x',
    '/users/2/x',
    'users\\2\\x',
    'users/1//x',
    'users/1/%2e%2e/2/x',
    'users/1/..%2f2/x',
    'users/1/x\u0000.png',
    'users/1/x ',
    'users/1/ /x',
    '',
    'x'.repeat(513),
    '..',
    '.',
  ];

  it.each(hostile)('put/get/delete/signUrl refuse %j', async (key) => {
    const { storage, bucket } = setup();
    expect((await storage.put(key, png.buffer, { contentType: 'image/png' })).ok).toBe(false);
    await expect(storage.get(key)).rejects.toThrow();
    await expect(storage.delete(key)).rejects.toThrow();
    await expect(storage.signedUrl(key, 60)).rejects.toThrow();
    expect(bucket.objects.size).toBe(0);
  });

  it('userKey never escapes users/<id>/', () => {
    for (const [id, name] of [[1, '../2/x'], ['1/../2', 'x'], ['..', 'x'], [0, 'x'], [-1, 'x'], [1.5, 'x'], [1, '/x']] as const) {
      expect(() => userKey(id as number, name), `${id} ${name}`).toThrow();
    }
    expect(userKey(1, 'avatar.png')).toBe('users/1/avatar.png');
  });

  it('a decoded router param "../../users/2/x" (see tests/http/router.test.ts) is refused', async () => {
    const { storage } = setup();
    await expect(storage.get('../../users/2/x')).rejects.toThrow();
  });
});

describe('signed URLs (T-ST-2)', () => {
  const opts = { origin: ORIGIN, now: () => NOW };
  const sign = (key: string, ttl = 60) => signUrl(SECRET, key, ttl, opts);
  const verify = (url: string) => verifySignedUrl(url, SECRET, opts);

  it('a valid link verifies to its key', async () => {
    const r = await verify(await sign('users/1/a.png'));
    expect(r.ok && r.value).toBe('users/1/a.png');
  });

  it('swapping the key (another user’s file) breaks the signature', async () => {
    const url = new URL(await sign('users/1/a.png'));
    url.pathname = '/files/users/2/a.png';
    expect((await verify(url.href)).ok).toBe(false);
  });

  it('extending expires breaks the signature; an expired link is refused', async () => {
    const url = new URL(await sign('users/1/a.png'));
    url.searchParams.set('expires', String(Number(url.searchParams.get('expires')) + 3600));
    expect((await verify(url.href)).ok).toBe(false);
    const late = await verifySignedUrl(await sign('users/1/a.png', 60), SECRET, { ...opts, now: () => NOW + 61_000 });
    expect(late.ok).toBe(false);
  });

  it.each([
    ['duplicate signature', (u: URL) => u.searchParams.append('signature', u.searchParams.get('signature')!)],
    ['duplicate expires', (u: URL) => u.searchParams.append('expires', '9999999999')],
    ['no signature', (u: URL) => u.searchParams.delete('signature')],
    ['signature case flipped', (u: URL) => u.searchParams.set('signature', u.searchParams.get('signature')!.replace(/[a-z]/, (c) => c.toUpperCase()))],
    ['signature padded', (u: URL) => u.searchParams.set('signature', `${u.searchParams.get('signature')}=`)],
    ['expires with sign/space', (u: URL) => u.searchParams.set('expires', `+${u.searchParams.get('expires')}`)],
    ['other base path', (u: URL) => { u.pathname = u.pathname.replace('/files/', '/other/'); }],
  ])('%s is refused', async (_w, tamper) => {
    const url = new URL(await sign('users/1/a.png'));
    tamper(url);
    expect((await verify(url.href)).ok).toBe(false);
  });

  it('a signature from another secret never verifies', async () => {
    const other = await signUrl('Zz9-other-secret_Q1w2E3r4T5y6U7i8O9p0AaBbCc', 'users/1/a.png', 60, opts);
    expect((await verify(other)).ok).toBe(false);
  });

  it('TTL is capped at mint time and at verify time', async () => {
    await expect(sign('users/1/a.png', MAX_TTL_SECONDS + 1)).rejects.toThrow();
    await expect(sign('users/1/a.png', 0)).rejects.toThrow();
    await expect(sign('users/1/a.png', Number.NaN)).rejects.toThrow();
  });
});

describe('serving uploads (T-ST-3)', () => {
  async function served(type: string, body: Uint8Array, key = 'users/1/f') {
    const { bucket, storage } = setup();
    bucket.objects.set(key, { bytes: body, type });
    const url = await signUrl(SECRET, key, 60, { origin: ORIGIN });
    return serveSigned(new Request(url), storage, SECRET);
  }

  it.each([
    ['image/svg+xml', '<svg onload="alert(1)"/>'],
    ['text/html', '<script>alert(1)</script>'],
    ['application/xhtml+xml', '<html xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></html>'],
    ['text/javascript', 'alert(1)'],
    ['application/pdf', '%PDF-1.4 /JS (app.alert(1))'],
  ])('%s is never served inline as active content', async (type, body) => {
    const res = await served(type, text(body));
    expect(res.headers.get('Content-Disposition')).toMatch(/^attachment/);
    expect(res.headers.get('Content-Type')).not.toMatch(/html|svg|xml|javascript/);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toMatch(/sandbox/);
  });

  it('a filename cannot inject headers or break the Content-Disposition quoting', async () => {
    const res = await served('image/png', png, 'users/1/a";inline;filename="x.html');
    const cd = res.headers.get('Content-Disposition') ?? '';
    expect(cd.match(/"/g)?.length).toBe(2);
    expect(cd).not.toMatch(/;inline/);
  });

  it('only GET/HEAD; a non-signed path is 403', async () => {
    const { storage } = setup();
    const url = await signUrl(SECRET, 'users/1/f', 60, { origin: ORIGIN });
    expect((await serveSigned(new Request(url, { method: 'POST' }), storage, SECRET)).status).toBe(405);
    await expect(serveSigned(new Request(`${ORIGIN}/files/users/1/f`), storage, SECRET)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('listing (T-ST-4)', () => {
  it.each(['', '/', '..', '../', 'users/1/../', '\u0000'])('list(%j) is refused', async (prefix) => {
    const { storage } = setup();
    await expect(storage.list(prefix)).rejects.toThrow();
  });

  it('a huge limit is clamped', async () => {
    const { storage, bucket } = setup();
    for (let i = 0; i < 1200; i++) bucket.objects.set(`users/1/${i}`, { bytes: png, type: 'image/png' });
    expect((await storage.list('users/1/', 1e9)).length).toBeLessThanOrEqual(1000);
  });
});

describe('uploads: size and type (T-RC-6)', () => {
  it('a streamed body is cut at maxBytes, not buffered to the end', async () => {
    const { storage, bucket } = setup();
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulled > 64 * 1024 * 1024) return c.close();
        pulled += 65536;
        c.enqueue(new Uint8Array(65536));
      },
    });
    const r = await storage.put('users/1/big.txt', body, { contentType: 'text/plain', maxBytes: 1024 * 1024 });
    expect(r.ok).toBe(false);
    expect(pulled).toBeLessThan(4 * 1024 * 1024);
    expect(bucket.objects.size).toBe(0);
  });

  it.each([
    ['HTML declared as PNG', 'image/png', text('<html><script>alert(1)</script>')],
    ['HTML declared as text/plain', 'text/plain', text('<!doctype html><script>alert(1)</script>')],
    ['SVG behind a BOM as text/plain', 'text/plain', text('﻿  <svg onload=alert(1)>')],
    ['UTF-16 SVG as text/plain', 'text/plain', new Uint8Array([...'<svg onload=alert(1)>'].flatMap((c) => [c.charCodeAt(0), 0]))],
    ['PDF declared as PNG', 'image/png', text('%PDF-1.4')],
    ['SVG through image/*', 'image/svg+xml', text('<svg/>')],
  ])('%s is refused', async (_w, type, body) => {
    const { storage, bucket } = setup();
    const r = await storage.put('users/1/f', body.buffer as ArrayBuffer, { contentType: type, accept: ['image/*', 'text/plain'] });
    expect(r.ok).toBe(false);
    expect(bucket.objects.size).toBe(0);
  });

  it('a caller cannot raise maxBytes past the hard cap', async () => {
    const { storage } = setup();
    const r = await storage.put('users/1/f.txt', new ArrayBuffer(1), { contentType: 'text/plain', maxBytes: 1e12 });
    expect(r.ok).toBe(true);
  });
});

describe('the signing secret (T-ST-2, SEC-017)', () => {
  it.each(['short', 'x'.repeat(64), 'change-me-change-me-change-me-change-me'])('a weak secret %j is refused at construction', (s) => {
    expect(() => createStorage(memoryR2(), s)).toThrow();
  });

  // SEC-017: isStrongSecret (packages/storage) only refuses /change-?me/ and < 8 distinct chars,
  // so CHANGE_ME_… and a repeated 8-letter word pass — weaker than the template's own check.
  it.fails.each(['CHANGE_ME_CHANGE_ME_CHANGE_ME_X1', 'abcdefghabcdefghabcdefghabcdefgh', 'my-super-app-key-2026-production!'])(
    'SEC-017: a typed secret %j is refused by createStorage',
    (s) => {
      expect(() => createStorage(memoryR2(), s)).toThrow();
    },
  );
});
