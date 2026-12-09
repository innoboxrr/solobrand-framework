/** Page security (the HTML the Worker serves): one policy, nonce + strict-dynamic, extensions, framed paths. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CSP, buildCsp } from './headers.js';
import { createPageSecurity, nonceHtml } from './pages.js';

const HTML = '<!doctype html><html><head><link rel="modulepreload" href="/assets/a.js"><link rel="stylesheet" href="/assets/i.css"><link rel="icon" href="/f.svg"><script type="module" crossorigin src="/assets/index.js"></script><style>.x{}</style><script nonce="kept">1</script></head><body></body></html>';
const page = (body = HTML, type = 'text/html; charset=utf-8') => new Response(body, { headers: { 'content-type': type, 'content-length': String(body.length), etag: 'x' } });
const req = (path: string, method = 'GET') => new Request(`https://shop.test${path}`, { method });

describe('createPageSecurity', () => {
  it('sets the kernel’s headers and its CSP (nonce + strict-dynamic) on HTML; scripts, styles and stylesheet/modulepreload links get the nonce', async () => {
    const res = await createPageSecurity().apply(page(), req('/tienda'), 'N0NCE');
    const h = res.headers;
    expect(h.get('content-security-policy')).toBe(buildCsp(DEFAULT_CSP, 'N0NCE'));
    expect(h.get('content-security-policy')).toContain("script-src 'self' 'nonce-N0NCE' 'strict-dynamic'");
    expect([h.get('x-frame-options'), h.get('x-content-type-options'), h.get('referrer-policy'), h.get('cross-origin-opener-policy'), h.get('strict-transport-security')]).toEqual([
      'DENY',
      'nosniff',
      'strict-origin-when-cross-origin',
      'same-origin',
      'max-age=63072000; includeSubDomains',
    ]);
    expect(h.get('permissions-policy')).toContain('camera=()');
    expect(h.get('content-length')).toBeNull();
    const html = await res.text();
    expect(html).toContain('<script nonce="N0NCE" type="module"');
    expect(html).toContain('<style>.x{}</style>');
    expect(html).toContain('<link nonce="N0NCE" rel="modulepreload"');
    expect(html).toContain('<link nonce="N0NCE" rel="stylesheet"');
    expect(html).toContain('<link rel="icon"');
    expect(html).toContain('<script nonce="kept">');
  });

  it('a fresh nonce per call when none is given; HEAD keeps no body; not HTML: only nosniff', async () => {
    const s = createPageSecurity();
    const a = (await s.apply(page(), req('/'))).headers.get('content-security-policy');
    const b = (await s.apply(page(), req('/'))).headers.get('content-security-policy');
    expect(a).not.toBe(b);
    const head = await s.apply(new Response(null, { headers: { 'content-type': 'text/html' } }), req('/', 'HEAD'));
    expect(head.headers.get('content-security-policy')).toContain("'strict-dynamic'");
    const js = await s.apply(page('x()', 'text/javascript'), req('/assets/a.js'));
    expect(js.headers.get('x-content-type-options')).toBe('nosniff');
    expect(js.headers.get('content-security-policy')).toBeNull();
    expect((await s.apply(page(), new Request('http://localhost/'), 'n')).headers.get('strict-transport-security')).toBeNull();
  });

  it('extensions add exact https origins to their directive; framedBySelf opens only its paths to the app itself', () => {
    const s = createPageSecurity({ extensions: { frames: ['https://www.google.com'], images: ['https://maps.gstatic.com'] }, framedBySelf: ['/preview/'] });
    const csp = s.csp('/tienda', 'n');
    expect(csp).toContain("frame-src 'self' https://www.google.com");
    expect(csp).toContain("img-src 'self' data: blob: https://maps.gstatic.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(s.csp('/preview/home', 'n')).toContain("frame-ancestors 'self'");
    expect(s.csp('/preview', 'n')).toContain("frame-ancestors 'self'");
    expect(s.csp('/previews', 'n')).toContain("frame-ancestors 'none'");
  });

  it('a framed path also answers X-Frame-Options SAMEORIGIN', async () => {
    const res = await createPageSecurity({ framedBySelf: ['/preview'] }).apply(page(), req('/preview/x'), 'n');
    expect(res.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });

  it('refuses at creation: a wildcard, a path, http, an unknown extension, a bad framed path', () => {
    for (const bad of ['https://*.google.com', 'https://google.com/maps', 'http://google.com', "'unsafe-inline'", 'https://a.com;script-src *']) {
      expect(() => createPageSecurity({ extensions: { frames: [bad] } })).toThrow(TypeError);
    }
    expect(() => createPageSecurity({ extensions: { workers: ['https://a.com'] } as never })).toThrow(TypeError);
    for (const bad of ['preview', '/pre*', '/a/../b', '/a b']) expect(() => createPageSecurity({ framedBySelf: [bad] })).toThrow(TypeError);
  });

  it('nonceHtml: only same-origin script src and stylesheet/modulepreload links; never inline scripts or styles, other hosts, or what has one', () => {
    expect(nonceHtml('<script nonce="a" src="/x.js"></script><link rel="preconnect" href="/x"><SCRIPT src="b.js"></SCRIPT>', 'z')).toBe('<script nonce="a" src="/x.js"></script><link rel="preconnect" href="/x"><SCRIPT nonce="z" src="b.js"></SCRIPT>');
    expect(nonceHtml('<script>alert(1)</script><style>a{}</style><script src="https://evil.test/x.js"></script><script src="//evil.test/x.js"></script><link rel=stylesheet href=https://evil.test/a.css>', 'z')).toBe('<script>alert(1)</script><style>a{}</style><script src="https://evil.test/x.js"></script><script src="//evil.test/x.js"></script><link rel=stylesheet href=https://evil.test/a.css>');
    expect(nonceHtml("<link href='/a.css' rel='stylesheet'>", 'z')).toBe("<link nonce=\"z\" href='/a.css' rel='stylesheet'>");
  });
});

describe('the template’s web/public/_headers (one source)', () => {
  it('is exactly staticHeadersFile(): the same policy without a nonce', async () => {
    const { readFileSync } = await import('node:fs');
    const { staticHeadersFile } = await import('./pages.js');
    const file = readFileSync(new URL('../../../../templates/app/web/public/_headers', import.meta.url), 'utf8');
    expect(file).toBe(staticHeadersFile());
    expect(file).toContain("script-src 'self';");
    const csp = file.split('\n').find((l) => l.includes('Content-Security-Policy')) ?? '';
    expect(csp).not.toContain('nonce');
    expect(csp).not.toContain('strict-dynamic');
  });
});
