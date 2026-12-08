/** T-AU-2, T-AU-3, T-RC-3 — password hashing attacks. */
import { describe, expect, it, vi } from 'vitest';
import { checkPassword, MAX_PASSWORD_LENGTH, Pbkdf2PasswordHasher } from '../targets.js';

const hasher = new Pbkdf2PasswordHasher({ iterations: 10_000 });

describe('password storage (T-AU-3)', () => {
  it('two hashes of the same password differ (salted) and do not contain it', async () => {
    const a = await hasher.hash('correct horse battery staple');
    const b = await hasher.hash('correct horse battery staple');
    expect(a).not.toBe(b);
    expect(a).not.toContain('horse');
  });

  it.each([
    ['plain text stored by mistake', 'correct horse battery staple'],
    ['empty', ''],
    ['other algorithm', 'md5$abc$def'],
    ['downgraded iterations', 'pbkdf2_sha256$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
    ['truncated hash (short compare)', 'pbkdf2_sha256$10000$AAAAAAAAAAAAAAAAAAAAAA$AA'],
  ])('a stored value that is %s never verifies the password', async (_what, stored) => {
    expect(await hasher.verify('correct horse battery staple', stored)).toBe(false);
  });

  it('a hash written with huge iterations (DB tamper → CPU DoS) is refused without deriving at that cost', async () => {
    const subtle = vi.spyOn(crypto.subtle, 'deriveBits');
    const stored = 'pbkdf2_sha256$999999999$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(await hasher.verify('x'.repeat(12), stored)).toBe(false);
    for (const call of subtle.mock.calls) {
      const params = call[0] as { iterations?: number };
      expect(params.iterations ?? 0).toBeLessThanOrEqual(100_000);
    }
    subtle.mockRestore();
  });

  it('refuses iterations above the Workers cap at boot, not at login', () => {
    expect(() => new Pbkdf2PasswordHasher({ iterations: 210_000 })).toThrow();
  });
});

describe('password DoS (T-RC-3)', () => {
  it('a 1 MB password is refused before hashing', async () => {
    const huge = 'a'.repeat(1024 * 1024);
    expect(checkPassword(huge, { minLength: 12 })).toContain('auth.password.too_long');
    await expect(hasher.hash(huge)).rejects.toThrow();
    const subtle = vi.spyOn(crypto.subtle, 'importKey');
    expect(await hasher.verify(huge, await hasher.hash('x'.repeat(20)))).toBe(false);
    for (const call of subtle.mock.calls) expect((call[1] as Uint8Array).byteLength).toBeLessThanOrEqual(MAX_PASSWORD_LENGTH * 4);
    subtle.mockRestore();
  });
});

describe('enumeration by timing (T-AU-2)', () => {
  it('fakeVerify spends one PBKDF2 derivation at the configured cost, like a real verify', async () => {
    const subtle = vi.spyOn(crypto.subtle, 'deriveBits');
    await hasher.fakeVerify('whatever-password');
    const fake = subtle.mock.calls.map((c) => (c[0] as { iterations: number }).iterations);
    subtle.mockClear();
    await hasher.verify('whatever-password', await hasher.hash('another-password!'));
    const real = subtle.mock.calls.map((c) => (c[0] as { iterations: number }).iterations);
    subtle.mockRestore();
    expect(fake).toEqual([10_000]);
    expect(real.at(-1)).toBe(10_000);
  });

  it('common passwords are refused regardless of case', () => {
    expect(checkPassword('PASSWORD', { minLength: 1, rejectCommon: true })).toContain('auth.password.too_common');
  });
});
