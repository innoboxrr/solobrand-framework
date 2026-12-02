/** SEC-012: APP_KEY must be random bytes; placeholders and sentences are refused. */
import { describe, expect, it, vi } from 'vitest';
import { generateAppKey, isStrongAppKey } from '../app/support/appKey.js';

describe('APP_KEY', () => {
  it('a generated key is accepted, and two are never equal', () => {
    const a = generateAppKey();
    expect(isStrongAppKey(a)).toBe(true);
    expect(a).not.toBe(generateAppKey());
  });

  it('the placeholder of .dev.vars.example is refused', () => {
    expect(isStrongAppKey('CHANGE_ME')).toBe(false);
  });

  it.each([
    ['short', 'abc'],
    ['a sentence of 42 characters', 'change-me-to-32-or-more-random-characters'],
    ['a repeated character', 'a'.repeat(64)],
    ['a pattern', 'abcdabcdabcdabcdabcdabcdabcdabcdabcdabcdabcd'],
    ['not base64', `${'Zx9'.repeat(15)} !`],
    ['not a string', 42],
  ])('refuses %s', (_label, value) => {
    expect(isStrongAppKey(value)).toBe(false);
  });
});

describe('generateAppKey', () => {
  it('never returns a key that isStrongAppKey refuses: a draw that spells a placeholder word is drawn again', () => {
    // «xxx» in base64 is the bytes c7 1c 71: the first draw spells it, the second is random.
    const real = crypto.getRandomValues.bind(crypto);
    let calls = 0;
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
      calls++;
      if (calls === 1 && array instanceof Uint8Array) {
        real(array);
        array.set([0xc7, 0x1c, 0x71], 0);
        return array;
      }
      return real(array as never) as T;
    });
    try {
      const key = generateAppKey();
      expect(calls).toBe(2);
      expect(key.toLowerCase()).not.toContain('xxx');
      expect(isStrongAppKey(key)).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('a thousand keys in a row are all accepted (the suite makes hundreds of apps)', () => {
    for (let i = 0; i < 1000; i++) expect(isStrongAppKey(generateAppKey())).toBe(true);
  });
});
