/** SEC-012: APP_KEY must be random bytes; placeholders and sentences are refused. */
import { describe, expect, it } from 'vitest';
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
