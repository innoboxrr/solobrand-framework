/** T-BR-5, T-SE-3 — secure defaults on every response. */
import { describe, expect, it } from 'vitest';
import { secureHeaders } from '../targets.js';
import { ctx, run } from '../helpers/context.js';

describe('secure headers by default (T-BR-5, T-SE-3)', () => {
  it('defaults: CSP without unsafe-inline/eval, frame-ancestors none, HSTS ≥ 1y, nosniff', async () => {
    const r = await run(secureHeaders(), ctx());
    const h = r.response!.headers;
    const csp = h.get('Content-Security-Policy') ?? '';
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
    expect(csp).toMatch(/object-src 'none'/);
    expect(csp).toMatch(/base-uri 'none'/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
    const maxAge = Number(/max-age=(\d+)/.exec(h.get('Strict-Transport-Security') ?? '')?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(31_536_000);
    expect(h.get('X-Content-Type-Options')).toBe('nosniff');
    expect(h.get('X-Frame-Options')).toBe('DENY');
  });

  it('a handler cannot turn nosniff off', async () => {
    const r = await run(secureHeaders(), ctx(), async () => new Response('<svg/onload=alert(1)>', { headers: { 'X-Content-Type-Options': 'off' } }));
    expect(r.response!.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('a fresh nonce per request (no nonce reuse across users)', async () => {
    const nonce = async () => /'nonce-([^']+)'/.exec((await run(secureHeaders(), ctx())).response!.headers.get('Content-Security-Policy') ?? '')?.[1];
    const [a, b] = [await nonce(), await nonce()];
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
    expect((a ?? '').length).toBeGreaterThanOrEqual(22); // ≥ 128 bits base64url
  });

  it('CSP injection through configured sources is refused at boot', () => {
    expect(() => secureHeaders({ csp: { 'script-src': ["'self'; script-src *"] } })).toThrow();
    expect(() => secureHeaders({ csp: { 'script-src': ["'self'\r\nX-Evil: 1"] } })).toThrow();
  });

  it.todo('T-BR-5: error responses rendered by the kernel (419/429/404/500) carry the same headers (needs createKernel)');
});
