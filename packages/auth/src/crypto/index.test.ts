import { describe, expect, it } from 'vitest';
import { base64UrlDecode, base64UrlEncode, bytesToHex, randomBytes, randomToken, sha256Hex, timingSafeEqual } from './index.js';

describe('crypto helpers', () => {
  it('randomToken has ≥ 32 bytes of entropy, base64url, and never repeats', () => {
    const a = randomToken();
    const b = randomToken(8); // asking for less still yields 32
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(base64UrlDecode(a)?.length).toBe(32);
    expect(base64UrlDecode(b)?.length).toBe(32);
    expect(base64UrlDecode(randomToken(48))?.length).toBe(48);
    const seen = new Set(Array.from({ length: 200 }, () => randomToken()));
    expect(seen.size).toBe(200);
  });

  it('randomBytes rejects bad lengths and handles large ones', () => {
    expect(() => randomBytes(0)).toThrow();
    expect(() => randomBytes(1.5)).toThrow();
    expect(randomBytes(70000).length).toBe(70000);
  });

  it('base64url round-trips and rejects junk', () => {
    for (const n of [0, 1, 2, 3, 31, 32, 33]) {
      const bytes = randomBytes(n || 1).slice(0, n);
      expect(Array.from(base64UrlDecode(base64UrlEncode(bytes)) ?? [])).toEqual(Array.from(bytes));
    }
    expect(base64UrlDecode('a+b/')).toBeNull();
    expect(base64UrlDecode('abc$')).toBeNull();
    expect(base64UrlDecode('a')).toBeNull();
  });

  it('sha256Hex matches the known vector', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(await sha256Hex('abc'));
    expect(bytesToHex(new Uint8Array([0, 15, 255]))).toBe('000fff');
  });

  it('timingSafeEqual is correct for equal, different and different-length inputs', () => {
    expect(timingSafeEqual('secret', 'secret')).toBe(true);
    expect(timingSafeEqual('secret', 'secreT')).toBe(false);
    expect(timingSafeEqual('secre', 'secret')).toBe(false);
    expect(timingSafeEqual('secret!', 'secret')).toBe(false);
    expect(timingSafeEqual('', 'x')).toBe(false);
    expect(timingSafeEqual('x', '')).toBe(false);
    expect(timingSafeEqual('', '')).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
  });

  it('timingSafeEqual inspects every byte (no early exit)', () => {
    // A mismatch in the first byte and in the last byte must take the same path:
    // we prove no short-circuit by counting index reads on a proxied array.
    const reads = (mismatchAt: number): number => {
      let count = 0;
      const base = new Uint8Array(64).fill(7);
      const other = new Uint8Array(64).fill(7);
      other[mismatchAt] = 8;
      const spy = new Proxy(other, {
        get(target, prop) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) count++;
          const v: unknown = Reflect.get(target, prop, target);
          return typeof v === 'function' ? (v as (...args: unknown[]) => unknown).bind(target) : v;
        },
      });
      expect(timingSafeEqual(base, spy)).toBe(false);
      return count;
    };
    expect(reads(0)).toBe(reads(63));
    expect(reads(0)).toBe(64);
  });
});
