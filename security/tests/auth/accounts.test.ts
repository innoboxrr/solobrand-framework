/** T-AU-1, T-AU-2, T-AU-8, T-AU-12 — account flows through the public AccountService. */
import { describe, expect, it } from 'vitest';
import type { AuthConfig, PasswordHasher } from '@solobrand/auth';
import { createTranslator } from '@solobrand/core';
import { DatabaseAccountService, memoryMailer } from '../targets.js';
import { authDb } from '../helpers/auth-db.js';

/** Fast hasher that counts verifications (each one is a password guess). */
class CountingHasher implements PasswordHasher {
  verifies = 0;
  async hash(plain: string) {
    return `fake$${plain}`;
  }
  async verify(plain: string, hashed: string) {
    this.verifies++;
    await new Promise((r) => setTimeout(r, 1)); // real PBKDF2 takes time: let requests interleave
    return hashed === `fake$${plain}`;
  }
  needsRehash() {
    return false;
  }
}

const config: AuthConfig = {
  session: { cookie: '__Host-sb_session', idleMinutes: 120, absoluteDays: 30, sameSite: 'Lax' },
  tokens: { scopes: [], defaultTtlDays: 30, prefix: 'sb_' },
  passwords: { minLength: 12, rejectCommon: true, iterations: 100_000 },
  verification: { required: true, ttlMinutes: 60 },
  reset: { ttlMinutes: 60 },
  throttle: { maxAttempts: 5, decaySeconds: 60 },
  appUrl: 'https://victim.solobrand.app',
};

function setup() {
  const db = authDb();
  const hasher = new CountingHasher();
  const mailer = memoryMailer();
  const clock = { now: () => new Date('2026-11-28T12:00:00.000Z') };
  const accounts = new DatabaseAccountService({ db, hasher, mailer, config, clock, i18n: createTranslator('en') });
  return { db, hasher, mailer, accounts };
}

const PASSWORD = 'correct horse battery staple';

describe('brute force (T-AU-1)', () => {
  it('sequential guesses stop at maxAttempts', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    s.hasher.verifies = 0;
    for (let i = 0; i < 20; i++) await s.accounts.attempt('ana@x.test', `wrong-guess-${i}`, '198.51.100.1');
    expect(s.hasher.verifies).toBeLessThanOrEqual(5);
  });

  // SEC-007: the lockout key is email+IP (and IP alone), never the account alone: an attacker
  // who rotates addresses (IPv6 /64, botnet) gets a fresh budget on every one.
  it('SEC-007: one account is capped however many IPs the guesses come from', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    s.hasher.verifies = 0;
    for (let i = 0; i < 200; i++) await s.accounts.attempt('ana@x.test', `wrong-${i}`, `2001:db8::${i.toString(16)}`);
    expect(s.hasher.verifies).toBeLessThanOrEqual(50);
  });

  it('SEC-007 (verify): the account cap holds with 200 distinct IPv4 sources and 200 distinct /64s', async () => {
    for (const ipOf of [(i: number) => `198.51.${i >> 8}.${i & 255}`, (i: number) => `2001:db8:${i.toString(16)}::1`]) {
      const s = setup();
      await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
      s.hasher.verifies = 0;
      for (let i = 0; i < 200; i++) await s.accounts.attempt('ana@x.test', `wrong-${i}`, ipOf(i));
      expect(s.hasher.verifies).toBeLessThanOrEqual(50);
    }
  });

  it('SEC-007 (verify): IPv6 spellings of one /64 share a bucket; IPv4-mapped addresses do not collapse into one', async () => {
    const { ipBucket } = await import('../../../packages/auth/src/accounts/service.js');
    expect(ipBucket('2001:DB8:0:0:1::1')).toBe(ipBucket('2001:db8::2'));
    expect(ipBucket('2001:0db8:0000:0000:ffff::')).toBe(ipBucket('2001:db8::'));
    expect(ipBucket('198.51.100.1')).not.toBe(ipBucket('198.51.100.2'));
  });

  // SEC-011: the account-wide counter refuses BEFORE verifying, for every source: 11 addresses x 5
  // wrong guesses per window lock the real owner out even with the right password, and an IPv6 /48
  // holds 65 536 /64s. A reset lifts it only until the attacker's next 55 requests.
  // Fixed with OWASP device cookies (the finding's Fix): the owner's browser, known from an earlier
  // login, skips the account-wide counter; strangers stay capped, so SEC-007 stays closed.
  it('SEC-011: the owner with the right password still gets in while an attacker keeps the account locked', async () => {
    const s = setup();
    const ana = await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    if (!ana.ok) throw new Error('register');
    const device = await s.accounts.trustDevice(ana.value.id); // what the login route sets as __Host-sb_device
    for (let n = 0; n < 11; n++) for (let i = 0; i < 5; i++) await s.accounts.attempt('ana@x.test', `wrong-${i}`, `2001:db8:${n.toString(16)}::1`);
    expect((await s.accounts.attempt('ana@x.test', PASSWORD, '192.0.2.200')).ok).toBe(false); // a stranger: still capped
    const owner = await s.accounts.attemptFrom('ana@x.test', PASSWORD, '203.0.113.50', device);
    expect(owner.ok).toBe(true);
  });

  it('SEC-011 (verify): a stranger stays capped; the owner’s known device gets in; an attacker’s OWN device token buys nothing', async () => {
    const s = setup();
    const reg = await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    await s.accounts.register({ email: 'eve@x.test', password: PASSWORD });
    const anaId = reg.ok ? reg.value.id : 0;
    const anaDevice = await s.accounts.trustDevice(anaId);
    const eveRow = s.db.raw.prepare("SELECT id FROM users WHERE email = 'eve@x.test'").get() as { id: number };
    const eveDevice = await s.accounts.trustDevice(eveRow.id);
    // the attacker locks ana's account-wide counter from 20 /64s, presenting eve's trusted device
    for (let n = 0; n < 20; n++) for (let i = 0; i < 5; i++) await s.accounts.attemptFrom('ana@x.test', `wrong-${i}`, `2001:db8:${n.toString(16)}::1`, eveDevice);
    s.hasher.verifies = 0;
    for (let i = 0; i < 20; i++) await s.accounts.attemptFrom('ana@x.test', `wrong-x${i}`, `2001:db8:ff${i.toString(16)}::1`, eveDevice);
    expect(s.hasher.verifies).toBe(0); // still capped: eve's token is not a device of ana's account
    expect((await s.accounts.attemptFrom('ana@x.test', PASSWORD, '203.0.113.9', anaDevice)).ok).toBe(true);
    expect((await s.accounts.attemptFrom('ana@x.test', PASSWORD, '203.0.113.10', null)).ok).toBe(false);
  });

  it('SEC-011 (verify): a known device has its own small budget, and a password reset untrusts it', async () => {
    const s = setup();
    const reg = await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    const device = await s.accounts.trustDevice(reg.ok ? reg.value.id : 0);
    s.hasher.verifies = 0;
    for (let i = 0; i < 30; i++) await s.accounts.attemptFrom('ana@x.test', `wrong-${i}`, `198.51.100.${i}`, device);
    expect(s.hasher.verifies).toBeLessThanOrEqual(5); // a stolen device cookie is not unlimited guesses
    await s.accounts.requestPasswordReset('ana@x.test');
    const token = /token=([A-Za-z0-9_-]+)/.exec(s.mailer.sent.at(-1)!.text)?.[1] ?? '';
    expect((await s.accounts.resetPassword(token, 'a brand new passphrase 1')).ok).toBe(true);
    s.hasher.verifies = 0;
    for (let n = 0; n < 12; n++) for (let i = 0; i < 5; i++) await s.accounts.attemptFrom('ana@x.test', `w-${i}`, `2001:db8:a${n.toString(16)}::1`, null);
    expect((await s.accounts.attemptFrom('ana@x.test', 'a brand new passphrase 1', '203.0.113.11', device)).ok).toBe(false); // old device no longer trusted
  });

  // SEC-006: tooManyAttempts() is read BEFORE the password is verified and hit() written AFTER,
  // so N concurrent guesses all pass the check: the lockout caps sequential guesses only.
  it('SEC-006: 50 concurrent wrong guesses verify at most maxAttempts passwords', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    s.hasher.verifies = 0;
    await Promise.all(Array.from({ length: 50 }, (_, i) => s.accounts.attempt('ana@x.test', `wrong-${i}`, '198.51.100.1')));
    expect(s.hasher.verifies).toBeLessThanOrEqual(5);
  });

  it('email case/whitespace variants share one throttle bucket', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    s.hasher.verifies = 0;
    for (const e of ['ana@x.test', 'ANA@x.test', ' ana@x.test', 'Ana@X.Test ', 'aNa@x.TEST', 'ana@x.test', 'ana@x.test', 'ana@x.test']) {
      await s.accounts.attempt(e, 'wrong-password-1', '198.51.100.1');
    }
    expect(s.hasher.verifies).toBeLessThanOrEqual(5);
  });
});

describe('enumeration (T-AU-2)', () => {
  it('login: unknown email and wrong password give the same error and the same work', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    s.hasher.verifies = 0;
    const known = await s.accounts.attempt('ana@x.test', 'wrong-password-1', '198.51.100.2');
    const unknown = await s.accounts.attempt('nobody@x.test', 'wrong-password-1', '198.51.100.3');
    expect(s.hasher.verifies).toBe(2);
    expect(JSON.stringify(known)).toBe(JSON.stringify(unknown));
  });

  it('reset request answers nothing either way and mails only a real owner', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    s.mailer.sent.length = 0;
    expect(await s.accounts.requestPasswordReset('ana@x.test')).toBeUndefined();
    expect(await s.accounts.requestPasswordReset('nobody@x.test')).toBeUndefined();
    expect(s.mailer.sent.map((m) => m.to)).toEqual(['ana@x.test']);
  });

  // The service distinguishes register(existing) (conflict) by design; the HTTP layer hides it:
  // see tests/auth/provider-e2e.test.ts.
});

describe('reset tokens (T-AU-8)', () => {
  const tokenFrom = (text: string) => /token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? '';

  it('single use, newest-only, and stored hashed', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    await s.accounts.requestPasswordReset('ana@x.test');
    await s.accounts.requestPasswordReset('ana@x.test');
    const [first, second] = s.mailer.sent.filter((m) => m.subject && /token=/.test(m.text)).slice(-2).map((m) => tokenFrom(m.text));
    expect(JSON.stringify(s.db.raw.prepare('SELECT * FROM password_resets').all())).not.toContain(second);
    expect((await s.accounts.resetPassword(first!, 'a brand new passphrase 1')).ok).toBe(false);
    expect((await s.accounts.resetPassword(second!, 'a brand new passphrase 1')).ok).toBe(true);
    expect((await s.accounts.resetPassword(second!, 'another new passphrase 2')).ok).toBe(false);
  });

  it('a reset logs out every session and revokes every API token', async () => {
    const s = setup();
    const reg = await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    const id = reg.ok ? reg.value.id : 0;
    s.db.raw.prepare("INSERT INTO sessions (id_hash, user_id, csrf_hash, last_seen_at, expires_at) VALUES ('h', ?, 'c', '2026', '2027')").run(id);
    s.db.raw.prepare("INSERT INTO api_tokens (user_id, name, token_hash, scopes, created_at) VALUES (?, 'cli', 'th', '[]', '2026')").run(id);
    await s.accounts.requestPasswordReset('ana@x.test');
    const token = tokenFrom(s.mailer.sent.at(-1)!.text);
    expect((await s.accounts.resetPassword(token, 'a brand new passphrase 1')).ok).toBe(true);
    expect(s.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    expect(s.db.raw.prepare('SELECT revoked_at FROM api_tokens').get()).not.toEqual({ revoked_at: null });
  });

  it('the reset link points at the configured app origin, never a request-supplied host', async () => {
    const s = setup();
    await s.accounts.register({ email: 'ana@x.test', password: PASSWORD });
    await s.accounts.requestPasswordReset('ana@x.test');
    expect(s.mailer.sent.at(-1)!.text).toContain('https://victim.solobrand.app/');
  });
});

describe('email normalization (T-AU-12)', () => {
  it('Ana@X.test and ana@x.test are one account', async () => {
    const s = setup();
    expect((await s.accounts.register({ email: 'ana@x.test', password: PASSWORD })).ok).toBe(true);
    expect((await s.accounts.register({ email: ' Ana@X.TEST ', password: PASSWORD })).ok).toBe(false);
    expect((await s.accounts.attempt('ANA@x.test', PASSWORD, null)).ok).toBe(true);
  });
});
