import { describe, expect, it } from 'vitest';
import { base64UrlDecode } from '../crypto/index.js';
import { checkPassword, isCommonPassword, parsePasswordHash, passwordMessages, Pbkdf2PasswordHasher, WORKERS_MAX_PBKDF2_ITERATIONS } from './index.js';

const fast = new Pbkdf2PasswordHasher({ iterations: 10_000 });

describe('Pbkdf2PasswordHasher', () => {
  it('produces the self-describing format with a 16-byte salt and 32-byte hash', async () => {
    const h = await fast.hash('correct horse battery staple');
    const parts = h.split('$');
    expect(parts[0]).toBe('pbkdf2_sha256');
    expect(parts[1]).toBe('10000');
    expect(base64UrlDecode(parts[2] ?? '')?.length).toBe(16);
    expect(base64UrlDecode(parts[3] ?? '')?.length).toBe(32);
  });

  it('salts: the same password hashes differently each time', async () => {
    expect(await fast.hash('same password here')).not.toBe(await fast.hash('same password here'));
  });

  it('verifies the right password and refuses a wrong one', async () => {
    const h = await fast.hash('correct horse battery staple');
    expect(await fast.verify('correct horse battery staple', h)).toBe(true);
    expect(await fast.verify('correct horse battery stapler', h)).toBe(false);
    expect(await fast.verify('', h)).toBe(false);
  });

  it('matches the known PBKDF2-HMAC-SHA256 vector (interoperable format)', async () => {
    // PBKDF2-HMAC-SHA256("password", "saltSALTsaltSALT", 4096, 32), computed by OpenSSL (node:crypto).
    const stored = ['pbkdf2_sha256', '4096', 'c2FsdFNBTFRzYWx0U0FMVA', 'kVD6NM4ljz-g9JUH5Fappxkk9oLULzZIKyYYhI_Tjlo'].join('$');
    // A 4-byte salt is refused as malformed (we require ≥ 8 bytes).
    expect(await fast.verify('password', ['pbkdf2_sha256', '4096', 'c2FsdA', 'xeR41ZKIyEGqUw22hFxMjZYok6ABzk4RpJY4c6qYE0o'].join('$'))).toBe(false);
    // 4096 < 10 000: verify still accepts an older (weaker) hash, and flags it for rehash.
    expect(await fast.verify('password', stored)).toBe(true);
    expect(fast.needsRehash(stored)).toBe(true);
  });

  it('never throws on a malformed or tampered hash: just false', async () => {
    const h = await fast.hash('correct horse battery staple');
    const [a, it, s, x] = h.split('$') as [string, string, string, string];
    const flipped = x.slice(0, -2) + (x.at(-2) === 'A' ? 'B' : 'A') + (x.at(-1) ?? '');
    const bads = [
      '',
      'plain',
      ['bcrypt', it, s, x],
      [a, '0', s, x],
      [a, 'abc', s, x],
      [a, it, '!!', x],
      [a, it, s, flipped],
      [a, it, s],
      [a, '99999999999', s, x],
    ].map((v) => (Array.isArray(v) ? v.join('$') : v));
    for (const bad of bads) {
      expect(await fast.verify('correct horse battery staple', bad), bad).toBe(false);
    }
  });

  it('refuses a stored hash that asks for more iterations than allowed (no DoS by a planted hash)', async () => {
    const [a, , s, x] = (await fast.hash('x'.repeat(12))).split('$') as [string, string, string, string];
    const greedy = [a, String(WORKERS_MAX_PBKDF2_ITERATIONS + 1), s, x].join('$');
    expect(await fast.verify('x'.repeat(12), greedy)).toBe(false);
  });

  it('needsRehash when parameters are weaker than the config, or the hash is not ours', async () => {
    const weak = await fast.hash('some long password');
    const strong = new Pbkdf2PasswordHasher({ iterations: 20_000 });
    expect(strong.needsRehash(weak)).toBe(true);
    expect(strong.needsRehash(await strong.hash('some long password'))).toBe(false);
    expect(strong.needsRehash(['', '2y', '10', 'legacybcrypt'].join('$'))).toBe(true);
    expect(fast.needsRehash(await strong.hash('some long password'))).toBe(false);
  });

  it('fails at construction (boot) above the Workers PBKDF2 limit, not at login', () => {
    expect(() => new Pbkdf2PasswordHasher({ iterations: 210_000 })).toThrow(RangeError);
    expect(() => new Pbkdf2PasswordHasher({ iterations: 1000 })).toThrow(RangeError);
    expect(new Pbkdf2PasswordHasher({ iterations: 210_000, maxIterations: 600_000 }).iterations).toBe(210_000);
    expect(new Pbkdf2PasswordHasher().iterations).toBe(100_000);
  });

  it('refuses to hash an oversized password', async () => {
    await expect(fast.hash('a'.repeat(1025))).rejects.toThrow(RangeError);
    expect(await fast.verify('a'.repeat(5000), await fast.hash('a'.repeat(20)))).toBe(false);
  });

  it('fakeVerify always returns false', async () => {
    expect(await fast.fakeVerify('anything')).toBe(false);
  });

  it('parsePasswordHash reads the parameters back', async () => {
    const p = parsePasswordHash(await fast.hash('abcdefghijklmnop'));
    expect(p?.iterations).toBe(10_000);
    expect(p?.salt.length).toBe(16);
  });
});

describe('password policy', () => {
  it('enforces the minimum length in code points', () => {
    expect(checkPassword('short', { minLength: 12 })).toContain('auth.password.too_short');
    expect(checkPassword('🔒🔒🔒🔒🔒🔒🔒🔒🔒🔒🔒x', { minLength: 12 })).not.toContain('auth.password.too_short');
    expect(checkPassword('vivid-orange-kettle-42', { minLength: 12 })).toEqual([]);
  });

  it('refuses common passwords whatever the case or padding', () => {
    for (const p of ['password1234', 'PASSWORD1234', '  Qwerty123  ', 'iloveyou', '123456789012', 'contraseña123', 'aaaaaaaaaaaa', 'passwordpassword', 'abcabcabcabc', 'monkeymonkey']) {
      expect(isCommonPassword(p), p).toBe(true);
    }
    expect(checkPassword('qwertyuiop123', { minLength: 12, rejectCommon: true })).toEqual(['auth.password.too_common']);
    expect(checkPassword('qwertyuiop123', { minLength: 12 })).toEqual([]);
    expect(isCommonPassword('vivid-orange-kettle-42')).toBe(false);
  });

  it('rejectCommon: false (the app\'s choice) skips the common list, never the length rules', () => {
    expect(checkPassword('qwertyuiop123', { minLength: 12, rejectCommon: false })).toEqual([]);
    expect(checkPassword('password', { minLength: 8, rejectCommon: false })).toEqual([]);
    expect(checkPassword('qwertyuiop123', { minLength: 12, rejectCommon: true })).toEqual(['auth.password.too_common']);
    expect(checkPassword('1234567', { minLength: 8, rejectCommon: false })).toEqual(['auth.password.too_short']);
    expect(checkPassword('a1b2'.repeat(300), { minLength: 12, rejectCommon: false })).toEqual(['auth.password.too_long']);
  });

  it('refuses absurdly long passwords', () => {
    expect(checkPassword('a1b2'.repeat(300), { minLength: 12 })).toContain('auth.password.too_long');
  });

  it('every problem key has es and en text', () => {
    for (const key of ['auth.password.too_short', 'auth.password.too_long', 'auth.password.too_common'] as const) {
      expect(passwordMessages.es[key]).toBeTruthy();
      expect(passwordMessages.en[key]).toBeTruthy();
    }
  });
});
