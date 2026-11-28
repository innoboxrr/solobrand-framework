/**
 * T-AU-7, T-AU-9 — secret generation and constant-time comparison.
 * Wall-clock timing is too noisy for CI; instead we prove the comparison has no early
 * exit by counting element reads through a Proxy-backed Uint8Array-like view.
 */
import { describe, expect, it } from 'vitest';
import { authTimingSafeEqual, httpTimingSafeEqual, randomToken, sha256Hex } from '../targets.js';

const impls = { http: httpTimingSafeEqual, auth: authTimingSafeEqual } as const;

describe.each(Object.entries(impls))('timingSafeEqual (%s) correctness (T-AU-9)', (_name, eq) => {
  it.each([
    ['', '', true],
    ['abc', 'abc', true],
    ['abc', 'abd', false],
    ['abc', 'ab', false],
    ['ab', 'abc', false],
    ['', 'a', false],
    ['a', '', false],
    ['a\u0000', 'a', false],
    ['é', 'é', false],
  ])('%j vs %j → %s', (a, b, expected) => {
    expect(eq(a, b)).toBe(expected);
  });
});

describe('auth timingSafeEqual does no early exit (T-AU-9)', () => {
  function counting(bytes: Uint8Array): { view: Uint8Array; reads: () => number } {
    let n = 0;
    const view = new Proxy(bytes, {
      get(target, prop) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) n++;
        const v = Reflect.get(target, prop, target) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    return { view, reads: () => n };
  }

  it('reads the same number of bytes whether the first or the last byte differs', () => {
    const secret = new Uint8Array(64).fill(7);
    const early = new Uint8Array(64).fill(7);
    early[0] = 8;
    const late = new Uint8Array(64).fill(7);
    late[63] = 8;
    const a = counting(early);
    const b = counting(late);
    expect(authTimingSafeEqual(a.view, secret)).toBe(false);
    expect(authTimingSafeEqual(b.view, secret)).toBe(false);
    expect(a.reads()).toBe(b.reads());
    expect(a.reads()).toBeGreaterThanOrEqual(64);
  });
});

describe('secret tokens (T-AU-7)', () => {
  it('never fewer than 32 random bytes, even if a caller asks for fewer', () => {
    expect(randomToken(4).length).toBeGreaterThanOrEqual(43);
    expect(randomToken().length).toBeGreaterThanOrEqual(43);
  });

  it('base64url only (safe in headers, cookies and URLs) and unique', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const t = randomToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]+$/);
      seen.add(t);
    }
    expect(seen.size).toBe(2000);
  });

  it('stored form is SHA-256 hex, not reversible to the token', async () => {
    const t = randomToken();
    const h = await sha256Hex(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain(t);
  });
});
