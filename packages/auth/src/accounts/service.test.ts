import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Pbkdf2PasswordHasher } from '../passwords/index.js';
import { sha256Hex } from '../crypto/index.js';
import { CountingHasher, GOOD_PASSWORD, harness, tokenFromMail, type Harness } from './fixtures.test.js';
import { accountMessages } from './messages.js';
import { accountMigrations } from './migrations.js';
import { passwordProblems } from './policy.js';
import { normalizeEmail } from './email.js';
import { renderAccountMail } from './mail.js';
import type { Primitive } from '@solobrand/db';
import { testTranslator, testConfig } from './fixtures.test.js';

async function registered(h: Harness, email = 'ana@example.com', password = GOOD_PASSWORD) {
  const r = await h.accounts.register({ email, password, name: 'Ana' });
  if (!r.ok) throw new Error(`register failed: ${r.error.messageKey}`);
  return r.value;
}

const errorOf = <T>(r: { ok: true; value: T } | { ok: false; error: { code: string; messageKey: string; errors?: unknown; params?: unknown } }) => {
  if (r.ok) throw new Error('expected an error');
  return r.error;
};

describe('register', () => {
  it('creates the user with a normalized e-mail, hashes the password and mails a verification link', async () => {
    const h = harness();
    const user = await registered(h, '  Ana@Example.COM ');
    expect(user).toMatchObject({ email: 'ana@example.com', name: 'Ana', email_verified_at: null });
    const row = h.db.raw.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string };
    expect(row.password_hash).toBe(`fake$${GOOD_PASSWORD}`);
    expect(JSON.stringify(user)).not.toContain('password');
    const mail = h.mailer.last('ana@example.com');
    expect(mail?.subject).toBe('Verify your e-mail address');
    expect(mail?.text).toContain('https://app.example.com/auth/verify-email?token=');
    // P26-22-F2: account mail is access mail, counted apart from the app's daily quota.
    expect(mail?.purpose).toBe('access');
    expect(h.events.map((e) => e.event)).toContain('auth.registered');
  });

  it('refuses a duplicate e-mail (case-insensitive) without creating a second user', async () => {
    const h = harness();
    await registered(h);
    const r = await h.accounts.register({ email: 'ANA@example.com', password: GOOD_PASSWORD });
    expect(errorOf(r)).toMatchObject({ code: 'conflict', messageKey: 'auth.email_taken' });
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });
  });

  it('enforces the password policy: hasher rules + not the e-mail', async () => {
    const h = harness();
    expect(errorOf(await h.accounts.register({ email: 'a@b.co', password: 'short' })).errors).toEqual({ password: ['auth.password.too_short?min=12'] });
    expect(errorOf(await h.accounts.register({ email: 'a@b.co', password: 'password1234' })).errors).toEqual({ password: ['auth.password.too_common'] });
    expect(errorOf(await h.accounts.register({ email: 'long.address@b.co', password: 'Long.Address@B.co' })).errors).toEqual({
      password: ['auth.password.same_as_email'],
    });
    expect(errorOf(await h.accounts.register({ email: 'not-an-email', password: GOOD_PASSWORD })).errors).toEqual({ email: ['auth.email_invalid'] });
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });
  });

  it('passwordProblems carries the min length as a param', () => {
    expect(passwordProblems('xy7', testConfig)).toEqual([{ key: 'auth.password.too_short', params: { min: 12 } }]);
    expect(passwordProblems(undefined, testConfig)).toEqual([{ key: 'auth.password.required' }]);
  });
});

describe('the app\'s password policy (auth.passwords)', () => {
  it('rejectCommon: false lets register, reset and change take a common password; the length floor still applies', async () => {
    const h = harness({ config: { passwords: { minLength: 8, rejectCommon: false, iterations: 10_000 } } });
    const user = await registered(h, 'ana@example.com', 'password');
    await h.accounts.requestPasswordReset('ana@example.com');
    expect((await h.accounts.resetPassword(tokenFromMail(h.mailer, 'ana@example.com'), 'iloveyou')).ok).toBe(true);
    expect((await h.accounts.changePassword(user.id, 'iloveyou', '12345678')).ok).toBe(true);
    expect(errorOf(await h.accounts.changePassword(user.id, '12345678', 'qwerty1')).errors).toEqual({ password: ['auth.password.too_short?min=8'] });
    expect(errorOf(await h.accounts.register({ email: 'bob@example.com', password: 'bob@example.com' })).errors).toEqual({
      password: ['auth.password.same_as_email'],
    });
  });

  it('without rejectCommon (the default) a common password is taken on every path', async () => {
    const h = harness({ config: { passwords: { minLength: 8, iterations: 10_000 } } });
    const user = await registered(h, 'ana@example.com', 'password');
    expect((await h.accounts.changePassword(user.id, 'password', '12345678')).ok).toBe(true);
  });

  it('rejectCommon: true refuses common passwords on every path', async () => {
    const h = harness({ config: { passwords: { minLength: 8, rejectCommon: true, iterations: 10_000 } } });
    expect(errorOf(await h.accounts.register({ email: 'bob@example.com', password: 'password' })).errors).toEqual({ password: ['auth.password.too_common'] });
    const user = await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    expect(errorOf(await h.accounts.resetPassword(tokenFromMail(h.mailer, 'ana@example.com'), 'iloveyou')).errors).toEqual({ password: ['auth.password.too_common'] });
    expect(errorOf(await h.accounts.changePassword(user.id, GOOD_PASSWORD, '12345678')).errors).toEqual({ password: ['auth.password.too_common'] });
  });

  it('passwordProblems follows passwords.rejectCommon', () => {
    expect(passwordProblems('password1234', testConfig)).toEqual([{ key: 'auth.password.too_common' }]);
    expect(passwordProblems('password1234', { passwords: { ...testConfig.passwords, rejectCommon: true } })).toEqual([{ key: 'auth.password.too_common' }]);
    expect(passwordProblems('password1234', { passwords: { ...testConfig.passwords, rejectCommon: false } })).toEqual([]);
    expect(passwordProblems('password1234', { passwords: { minLength: 8, iterations: 10_000 } })).toEqual([]);
  });
});

describe('attempt (login)', () => {
  it('logs in with the right password, in any e-mail case', async () => {
    const h = harness();
    const user = await registered(h);
    const r = await h.accounts.attempt(' ANA@example.com', GOOD_PASSWORD, '203.0.113.1');
    expect(r.ok && r.value.id).toBe(user.id);
    expect(h.events.map((e) => e.event)).toContain('auth.login');
  });

  it('re-hashes when the stored hash is weaker than the config', async () => {
    const h = harness();
    const user = await registered(h);
    h.db.raw.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(`weak$${GOOD_PASSWORD}`, user.id);
    expect((await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, null)).ok).toBe(true);
    const row = h.db.raw.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string };
    expect(row.password_hash).toBe(`fake$${GOOD_PASSWORD}`);
  });

  it('refuses an empty or non-string password even if a hash would match it', async () => {
    const h = harness();
    const user = await registered(h);
    h.db.raw.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run('fake$', user.id);
    expect((await h.accounts.attempt('ana@example.com', '', null)).ok).toBe(false);
  });
});

describe('attack: account enumeration', () => {
  it('login: same code, key, fields and hash work for an unknown e-mail and a wrong password', async () => {
    const hasher = new CountingHasher();
    const h = harness({ hasher });
    await registered(h);
    await h.accounts.attempt('warmup@example.com', 'x', '198.51.100.9');

    const before1 = hasher.verifies;
    const wrong = errorOf(await h.accounts.attempt('ana@example.com', 'wrong password!', '203.0.113.1'));
    const work1 = hasher.verifies - before1;
    const before2 = hasher.verifies;
    const unknown = errorOf(await h.accounts.attempt('nobody@example.com', 'wrong password!', '203.0.113.1'));
    const work2 = hasher.verifies - before2;

    expect(unknown).toEqual(wrong);
    expect(wrong).toMatchObject({ code: 'validation_failed', errors: { email: ['auth.failed'] } });
    expect(work1).toBe(1);
    expect(work2).toBe(1);
  });

  it('login work: unknown e-mail and wrong password run the same number of PBKDF2 derivations (real hasher)', async () => {
    // Counts work, not milliseconds: independent of the machine and of coverage instrumentation.
    const h = harness({ hasher: new Pbkdf2PasswordHasher({ iterations: 10_000 }) });
    await registered(h);
    await h.accounts.attempt('warm@example.com', 'wrong password!', null); // builds the dummy hash once
    const spy = vi.spyOn(crypto.subtle, 'deriveBits');
    try {
      const work = async (email: string) => {
        spy.mockClear();
        await h.accounts.attempt(email, 'wrong password!', null);
        return spy.mock.calls.map((c) => (c[0] as Pbkdf2Params).iterations);
      };
      const known = await work('ana@example.com');
      const unknown = await work('nobody@example.com');
      expect(known).toEqual([10_000]);
      expect(unknown).toEqual(known);
    } finally {
      spy.mockRestore();
    }
  });

  it('forgot-password: nothing observable differs (void, no throw); only the owner gets mail', async () => {
    const h = harness();
    await registered(h);
    h.mailer.sent.length = 0;
    await expect(h.accounts.requestPasswordReset('ana@example.com')).resolves.toBeUndefined();
    await expect(h.accounts.requestPasswordReset('nobody@example.com')).resolves.toBeUndefined();
    await expect(h.accounts.requestPasswordReset('garbage')).resolves.toBeUndefined();
    expect(h.mailer.sent.map((m) => m.to)).toEqual(['ana@example.com']);
  });

  it('register: a taken e-mail costs a hash too and mails the OWNER, never says so to the caller in a mail', async () => {
    const hasher = new CountingHasher();
    const h = harness({ hasher });
    await registered(h);
    h.mailer.sent.length = 0;
    const before = hasher.hashes;
    await h.accounts.register({ email: 'ana@example.com', password: 'another good passphrase' });
    expect(hasher.hashes - before).toBe(1);
    expect(h.mailer.sent).toHaveLength(1);
    expect(h.mailer.sent[0]?.subject).toBe('Your account already exists');
    // P26-22-F2 (SB·6): anyone can set it off toward any address, so it never spends the access count.
    expect(h.mailer.sent[0]).not.toHaveProperty('purpose');
    // The SPA's login page (AUTH_PAGES), never `/auth/login`: a GET there reaches the Worker and is a 404.
    expect(h.mailer.sent[0]?.text).toContain('https://app.example.com/login');
    expect(h.mailer.sent[0]?.text).not.toContain('/auth/login');
    // Mail-bomb guard: a second try in the window does not mail again.
    await h.accounts.register({ email: 'ana@example.com', password: 'another good passphrase' });
    expect(h.mailer.sent).toHaveLength(1);
  });

  it('resend verification for unknown or verified users is silent', async () => {
    const h = harness();
    await expect(h.accounts.sendVerification(999)).resolves.toBeUndefined();
    expect(h.mailer.sent).toHaveLength(0);
  });
});

describe('attack: brute force', () => {
  it('locks the email+ip pair after maxAttempts, even for the right password, until the window decays', async () => {
    const h = harness();
    await registered(h);
    for (let i = 0; i < 5; i++) expect(errorOf(await h.accounts.attempt('ana@example.com', `guess ${i}`, '203.0.113.7')).code).toBe('validation_failed');

    const locked = errorOf(await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '203.0.113.7'));
    expect(locked).toMatchObject({ code: 'rate_limited', messageKey: 'auth.throttled', params: { seconds: 900, retryAfter: 900 } });
    expect(h.events.map((e) => e.event)).toContain('auth.lockout');

    // Another IP is not locked out by the attacker (no DoS on the owner).
    expect((await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '192.0.2.50')).ok).toBe(true);

    h.clock.advance(899_000);
    expect(errorOf(await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '203.0.113.7')).code).toBe('rate_limited');
    h.clock.advance(1_000);
    expect((await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '203.0.113.7')).ok).toBe(true);
  });

  it('a locked-out unknown e-mail answers exactly like a locked-out real one', async () => {
    const h = harness();
    await registered(h);
    for (let i = 0; i < 5; i++) {
      await h.accounts.attempt('ana@example.com', 'nope', '203.0.113.7');
      await h.accounts.attempt('nobody@example.com', 'nope', '203.0.113.7');
    }
    expect(errorOf(await h.accounts.attempt('nobody@example.com', 'x', '203.0.113.7'))).toEqual(
      errorOf(await h.accounts.attempt('ana@example.com', 'x', '203.0.113.7')),
    );
  });

  it('caps one IP spraying many addresses', async () => {
    const h = harness();
    for (let i = 0; i < 50; i++) await h.accounts.attempt(`victim${i}@example.com`, 'nope', '203.0.113.66');
    expect(errorOf(await h.accounts.attempt('fresh@example.com', 'nope', '203.0.113.66')).code).toBe('rate_limited');
  });

  it('a success clears the pair counter', async () => {
    const h = harness();
    await registered(h);
    for (let i = 0; i < 4; i++) await h.accounts.attempt('ana@example.com', 'nope', '203.0.113.7');
    expect((await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '203.0.113.7')).ok).toBe(true);
    for (let i = 0; i < 4; i++) await h.accounts.attempt('ana@example.com', 'nope', '203.0.113.7');
    expect((await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '203.0.113.7')).ok).toBe(true);
  });

  it('stores no e-mail or IP in auth_attempts', async () => {
    const h = harness();
    await h.accounts.attempt('ana@example.com', 'nope', '203.0.113.7');
    const dump = JSON.stringify(h.db.raw.prepare('SELECT * FROM auth_attempts').all());
    expect(dump).not.toContain('ana');
    expect(dump).not.toContain('203.0.113.7');
  });

  it('changePassword is throttled per user', async () => {
    const h = harness();
    const user = await registered(h);
    for (let i = 0; i < 5; i++) await h.accounts.changePassword(user.id, 'wrong', 'new good passphrase!');
    expect(errorOf(await h.accounts.changePassword(user.id, GOOD_PASSWORD, 'new good passphrase!')).code).toBe('rate_limited');
  });
});

describe('email verification', () => {
  it('verifies with the mailed token, once', async () => {
    const h = harness();
    const user = await registered(h);
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    const r = await h.accounts.verifyEmail(token);
    expect(r.ok && r.value.email_verified_at).toBe('2026-11-28T10:00:00.000Z');
    expect(errorOf(await h.accounts.verifyEmail(token)).errors).toEqual({ token: ['auth.token_invalid'] });
    expect(h.events.some((e) => e.event === 'auth.verified' && JSON.stringify(e.payload) === JSON.stringify({ userId: user.id }))).toBe(true);
  });

  it('stores only the SHA-256 of the token', async () => {
    const h = harness();
    await registered(h);
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    const rows = h.db.raw.prepare('SELECT token_hash FROM email_verifications').all() as { token_hash: string }[];
    expect(rows.map((r) => r.token_hash)).toEqual([await sha256Hex(token)]);
    expect(JSON.stringify(h.db.raw.prepare('SELECT * FROM email_verifications').all())).not.toContain(token);
  });

  it('expires', async () => {
    const h = harness();
    await registered(h);
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    h.clock.advance(60 * 60_000);
    expect((await h.accounts.verifyEmail(token)).ok).toBe(false);
  });

  it('a new link spends the older one', async () => {
    const h = harness();
    const user = await registered(h);
    const first = tokenFromMail(h.mailer, 'ana@example.com');
    await h.accounts.sendVerification(user.id);
    const second = tokenFromMail(h.mailer, 'ana@example.com');
    expect(second).not.toBe(first);
    expect((await h.accounts.verifyEmail(first)).ok).toBe(false);
    expect((await h.accounts.verifyEmail(second)).ok).toBe(true);
  });

  it("attack: a signed-in user cannot spend another user's link (and does not burn it)", async () => {
    const h = harness();
    const ana = await registered(h, 'ana@example.com');
    const anaToken = tokenFromMail(h.mailer, 'ana@example.com');
    const eve = await registered(h, 'eve@example.com');

    expect(errorOf(await h.accounts.verifyEmailFor(anaToken, eve.id)).errors).toEqual({ token: ['auth.token_invalid'] });
    const rows = h.db.raw.prepare('SELECT id, email_verified_at FROM users ORDER BY id').all();
    expect(rows).toEqual([
      { id: ana.id, email_verified_at: null },
      { id: eve.id, email_verified_at: null },
    ]);
    const r = await h.accounts.verifyEmailFor(anaToken, ana.id);
    expect(r.ok && r.value.id).toBe(ana.id);
  });

  it('refuses malformed tokens before any lookup', async () => {
    const h = harness();
    for (const bad of ['', 'short', "' OR 1=1 --", 'a'.repeat(500)]) expect((await h.accounts.verifyEmail(bad)).ok).toBe(false);
  });

  it('throttles resends per user', async () => {
    const h = harness();
    const user = await registered(h);
    for (let i = 0; i < 10; i++) await h.accounts.sendVerification(user.id);
    expect(h.mailer.sent.filter((m) => m.subject.startsWith('Verify'))).toHaveLength(5);
  });
});

describe('password reset', () => {
  async function withSessionsAndTokens(h: Harness, userId: number) {
    h.db.raw.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ('s1', ?, '2099-01-01'), ('s2', ?, '2099-01-01')").run(userId, userId);
    h.db.raw
      .prepare("INSERT INTO api_tokens (user_id, name, token_hash, scopes, created_at) VALUES (?, 'cli', 'h1', '[]', 'x'), (?, 'ci', 'h2', '[]', 'x')")
      .run(userId, userId);
  }

  it('resets with the mailed token, revokes every session and API token, and notifies the owner', async () => {
    const h = harness();
    const user = await registered(h);
    await withSessionsAndTokens(h, user.id);
    const other = await registered(h, 'bob@example.com');
    await withSessionsAndTokens(h, other.id).catch(() => undefined);
    h.db.raw.prepare("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ('bob', ?, '2099-01-01')").run(other.id);

    await h.accounts.requestPasswordReset('ana@example.com');
    // P26-22-F2: the reset the person asked for counts as access.
    expect(h.mailer.last('ana@example.com')?.purpose).toBe('access');
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    const r = await h.accounts.resetPassword(token, 'brand new passphrase');
    expect(r.ok).toBe(true);

    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(user.id)).toEqual({ n: 0 });
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE user_id = ? AND revoked_at IS NULL').get(user.id)).toEqual({ n: 0 });
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(other.id)).toEqual({ n: 1 });
    expect((await h.accounts.attempt('ana@example.com', 'brand new passphrase', null)).ok).toBe(true);
    expect((await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, null)).ok).toBe(false);
    expect(h.mailer.last('ana@example.com')?.subject).toBe('Your password was changed');
    expect(h.mailer.last('ana@example.com')?.text).toContain('https://app.example.com/forgot-password');
    expect(h.mailer.last('ana@example.com')?.text).not.toContain('/auth/forgot-password');
    // A notice, not access (SB·6): it goes on the app's normal count.
    expect(h.mailer.last('ana@example.com')).not.toHaveProperty('purpose');
  });

  it('attack: a reset token cannot be reused', async () => {
    const h = harness();
    await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    expect((await h.accounts.resetPassword(token, 'brand new passphrase')).ok).toBe(true);
    expect(errorOf(await h.accounts.resetPassword(token, 'attacker passphrase!')).errors).toEqual({ token: ['auth.token_invalid'] });
    expect((await h.accounts.attempt('ana@example.com', 'brand new passphrase', null)).ok).toBe(true);
  });

  it('attack: concurrent use of one token — exactly one wins', async () => {
    const h = harness();
    await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    const results = await Promise.all([
      h.accounts.resetPassword(token, 'first new passphrase'),
      h.accounts.resetPassword(token, 'second new passphrase'),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it('attack: a reset link issued before a password change stops working', async () => {
    const h = harness();
    const user = await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    expect((await h.accounts.changePassword(user.id, GOOD_PASSWORD, 'changed passphrase!!')).ok).toBe(true);
    expect((await h.accounts.resetPassword(token, 'attacker passphrase!')).ok).toBe(false);
    expect((await h.accounts.attempt('ana@example.com', 'changed passphrase!!', null)).ok).toBe(true);
  });

  it('attack: an older reset link stops working once a newer one is used', async () => {
    const h = harness({ config: { throttle: { maxAttempts: 5, decaySeconds: 900 } } });
    await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    const old = tokenFromMail(h.mailer, 'ana@example.com');
    await h.accounts.requestPasswordReset('ana@example.com');
    const fresh = tokenFromMail(h.mailer, 'ana@example.com');
    expect((await h.accounts.resetPassword(fresh, 'brand new passphrase')).ok).toBe(true);
    expect((await h.accounts.resetPassword(old, 'attacker passphrase!')).ok).toBe(false);
  });

  it('expires after reset.ttlMinutes', async () => {
    const h = harness();
    await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    h.clock.advance(60 * 60_000);
    expect((await h.accounts.resetPassword(token, 'brand new passphrase')).ok).toBe(false);
  });

  it('a weak new password keeps the token usable', async () => {
    const h = harness();
    await registered(h);
    await h.accounts.requestPasswordReset('ana@example.com');
    const token = tokenFromMail(h.mailer, 'ana@example.com');
    expect(errorOf(await h.accounts.resetPassword(token, 'short')).errors).toEqual({ password: ['auth.password.too_short?min=12'] });
    expect((await h.accounts.resetPassword(token, 'brand new passphrase')).ok).toBe(true);
  });

  it('throttles reset mails per address', async () => {
    const h = harness();
    await registered(h);
    h.mailer.sent.length = 0;
    for (let i = 0; i < 10; i++) await h.accounts.requestPasswordReset('ana@example.com');
    expect(h.mailer.sent).toHaveLength(5);
  });
});

describe('changePassword', () => {
  it('needs the current password, closes every session and revokes every API token (AUD-27)', async () => {
    const h = harness();
    const user = await registered(h);
    h.db.raw.prepare("INSERT INTO sessions (id_hash, user_id) VALUES ('s1', ?)").run(user.id);
    h.db.raw.prepare("INSERT INTO api_tokens (user_id, name, token_hash, scopes, created_at) VALUES (?, 'cli', 'h1', '[]', 'x')").run(user.id);

    expect(errorOf(await h.accounts.changePassword(user.id, 'wrong', 'new good passphrase!')).errors).toEqual({
      current_password: ['auth.password.current_invalid'],
    });
    expect(errorOf(await h.accounts.changePassword(user.id, GOOD_PASSWORD, 'short')).errors).toEqual({ password: ['auth.password.too_short?min=12'] });
    expect((await h.accounts.changePassword(user.id, GOOD_PASSWORD, 'new good passphrase!')).ok).toBe(true);
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    expect(h.db.raw.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE revoked_at IS NULL').get()).toEqual({ n: 0 });
    expect(errorOf(await h.accounts.changePassword(999, 'x', 'y')).code).toBe('not_found');
  });
});

describe('mail, messages, migrations', () => {
  it('renders es and en, escaping the link in HTML', () => {
    const es = renderAccountMail(testTranslator('es'), 'reset', { url: 'https://a.example/x?token=a"b<c', minutes: 60 });
    expect(es.subject).toBe('Restablece tu contraseña');
    expect(es.text).toContain('El enlace caduca en 60 minutos.');
    expect(es.html).toContain('token=a&quot;b&lt;c');
    expect(es.html).not.toContain('a"b<c');
    expect(renderAccountMail(testTranslator('en'), 'verify', { url: 'https://a.example' }).subject).toBe('Verify your e-mail address');
  });

  it('messages.ts mirrors messages/*.json and es/en have the same keys', () => {
    for (const locale of ['es', 'en'] as const) {
      const json: unknown = JSON.parse(readFileSync(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8'));
      expect(accountMessages[locale]).toEqual(json);
    }
    expect(Object.keys(accountMessages.es).sort()).toEqual(Object.keys(accountMessages.en).sort());
  });

  it('every key the service emits exists in both locales', () => {
    const t = testTranslator('es');
    for (const key of ['auth.failed', 'auth.throttled', 'auth.token_invalid', 'auth.email_taken', 'auth.password.too_short', 'auth.password.current_invalid'])
      expect(t.t(key)).not.toBe(key);
  });

  it('migrations: ordered, unique names, users first; down drops', () => {
    const names = accountMigrations.map((m) => m.name);
    expect(names[0]).toBe('0001_01_01_000000_create_users_table');
    expect([...names].sort()).toEqual(names);
    const calls: string[] = [];
    const column = { nullable: () => column, default: () => column, unique: () => column, index: () => column, constrained: () => column, cascadeOnDelete: () => column, nullOnDelete: () => column };
    const blueprint = new Proxy({}, { get: (_t, prop: string) => (name?: string) => (calls.push(`${prop}:${name ?? ''}`), column) });
    const schema = {
      create: (table: string, build: (t: never) => void) => (calls.push(`create ${table}`), build(blueprint as never)),
      dropIfExists: (table: string) => calls.push(`drop ${table}`),
    };
    for (const m of accountMigrations) m.up(schema as never);
    expect(calls).toContain('create users');
    expect(calls).toContain('string:password_hash');
    expect(calls).toContain('string:token_hash');
    for (const m of accountMigrations) m.down(schema as never);
    expect(calls.filter((c) => c.startsWith('drop'))).toHaveLength(4);
  });

  it('normalizeEmail', () => {
    expect(normalizeEmail('  A@B.Co ')).toBe('a@b.co');
  });
});

describe('placeholders across every auth catalog', () => {
  it('use {param} (core Translator), never :param', async () => {
    const { passwordMessages } = await import('../passwords/index.js');
    const { tokenMessages } = await import('../tokens/index.js');
    for (const catalog of [accountMessages, passwordMessages, tokenMessages])
      for (const locale of ['es', 'en'] as const)
        for (const [key, text] of Object.entries(catalog[locale])) expect(`${key}: ${text}`).not.toMatch(/(^|[\s«"(]):[a-z]\w*/i);
  });

  it('renders the params in es and en', () => {
    for (const locale of ['es', 'en']) {
      const t = testTranslator(locale);
      expect(t.t('auth.password.too_short', { min: 12 })).toContain('12');
      expect(t.t('auth.tokens.missing_scope', { scope: 'posts:write' })).toContain('posts:write');
      expect(t.t('auth.tokens.scope_undeclared', { scope: 'admin' })).toContain('admin');
      expect(t.t('auth.throttled', { seconds: 900 })).toContain('900');
    }
  });
});

describe('throttle hardening (SEC-006, SEC-007)', () => {
  it('ipBucket groups IPv6 by /64 and leaves IPv4 alone', async () => {
    const { ipBucket } = await import('./service.js');
    expect(ipBucket('203.0.113.7')).toBe('203.0.113.7');
    expect(ipBucket('2001:db8::1')).toBe(ipBucket('2001:0db8:0:0:ffff::9'));
    expect(ipBucket('2001:db8:0:1::1')).not.toBe(ipBucket('2001:db8:0:2::1'));
    expect(ipBucket('2001:DB8::1')).toBe('2001:db8:0:0::/64');
  });

  it('concurrent guesses: at most maxAttempts reach the hasher', async () => {
    const hasher = new CountingHasher();
    const h = harness({ hasher });
    await registered(h);
    hasher.verifies = 0;
    await Promise.all(Array.from({ length: 40 }, (_, i) => h.accounts.attempt('ana@example.com', `guess ${i}`, '203.0.113.7')));
    expect(hasher.verifies).toBeLessThanOrEqual(5);
  });

  it('one account is capped across distinct /64s; a reset by the owner lifts it', async () => {
    const hasher = new CountingHasher();
    const h = harness({ hasher });
    await registered(h);
    hasher.verifies = 0;
    for (let i = 0; i < 80; i++) await h.accounts.attempt('ana@example.com', 'nope', `2001:db8:${i.toString(16)}::1`);
    expect(hasher.verifies).toBe(50);
    expect(errorOf(await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '192.0.2.1')).code).toBe('rate_limited');

    await h.accounts.requestPasswordReset('ana@example.com');
    expect((await h.accounts.resetPassword(tokenFromMail(h.mailer, 'ana@example.com'), 'brand new passphrase')).ok).toBe(true);
    expect((await h.accounts.attempt('ana@example.com', 'brand new passphrase', '192.0.2.1')).ok).toBe(true);
  });

  it('an unknown address is capped the same way (no enumeration through the lockout)', async () => {
    const h = harness();
    await registered(h);
    for (let i = 0; i < 51; i++) {
      await h.accounts.attempt('ana@example.com', 'nope', `198.51.${i}.1`);
      await h.accounts.attempt('nobody@example.com', 'nope', `198.51.${i}.1`);
    }
    expect(errorOf(await h.accounts.attempt('nobody@example.com', 'x', '192.0.2.9'))).toEqual(errorOf(await h.accounts.attempt('ana@example.com', 'x', '192.0.2.9')));
  });

  it('successes give the shared IP budget back (many users behind one NAT)', async () => {
    const h = harness();
    for (let i = 0; i < 60; i++) {
      await registered(h, `user${i}@example.com`);
      expect((await h.accounts.attempt(`user${i}@example.com`, GOOD_PASSWORD, '203.0.113.50')).ok).toBe(true);
    }
  });

  it('changePassword counts first: concurrent guesses verify at most maxAttempts', async () => {
    const hasher = new CountingHasher();
    const h = harness({ hasher });
    const user = await registered(h);
    hasher.verifies = 0;
    await Promise.all(Array.from({ length: 30 }, (_, i) => h.accounts.changePassword(user.id, `wrong ${i}`, 'new good passphrase!')));
    expect(hasher.verifies).toBeLessThanOrEqual(5);
  });
});

describe('known devices (SEC-011)', () => {
  /** 11 sources x 5 wrong guesses: the account-wide counter passes its budget (50). */
  async function attacked(h: Harness, wave = 0) {
    for (let n = 0; n < 11; n++) for (let i = 0; i < 5; i++) await h.accounts.attempt('ana@example.com', `nope ${i}`, `2001:db8:${wave}:${n.toString(16)}::1`);
  }

  it('the owner from a known device gets in from a new address while strangers stay capped', async () => {
    const h = harness();
    const user = await registered(h);
    const device = await h.accounts.trustDevice(user.id);
    await attacked(h);
    expect(errorOf(await h.accounts.attempt('ana@example.com', GOOD_PASSWORD, '192.0.2.1')).code).toBe('rate_limited');
    expect((await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, '203.0.113.99', device)).ok).toBe(true);
  });

  it('a known device has its own budget: wrong guesses with it lock only it', async () => {
    const hasher = new CountingHasher();
    const h = harness({ hasher });
    const user = await registered(h);
    const device = await h.accounts.trustDevice(user.id);
    hasher.verifies = 0;
    for (let i = 0; i < 20; i++) await h.accounts.attemptFrom('ana@example.com', `nope ${i}`, `2001:db8:${i.toString(16)}::1`, device);
    expect(hasher.verifies).toBe(5);
  });

  it('a forged, foreign or stale device token is a stranger', async () => {
    const h = harness();
    const ana = await registered(h);
    const bob = await registered(h, 'bob@example.com');
    const anaDevice = await h.accounts.trustDevice(ana.id);
    const bobDevice = await h.accounts.trustDevice(bob.id);
    await attacked(h);
    for (const token of ['A'.repeat(43), bobDevice, 'not a token'])
      expect(errorOf(await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, '203.0.113.99', token)).code).toBe('rate_limited');

    // A reset untrusts every device (the key is bound to the password hash).
    await h.accounts.requestPasswordReset('ana@example.com');
    await h.accounts.resetPassword(tokenFromMail(h.mailer, 'ana@example.com'), 'brand new passphrase');
    await attacked(h, 1);
    expect(errorOf(await h.accounts.attemptFrom('ana@example.com', 'brand new passphrase', '203.0.113.98', anaDevice)).code).toBe('rate_limited');
  });

  it('trustDevice rotates: the previous token stops working; only a digest is stored', async () => {
    const h = harness();
    const user = await registered(h);
    const first = await h.accounts.trustDevice(user.id);
    const second = await h.accounts.trustDevice(user.id, first);
    expect(JSON.stringify(h.db.raw.prepare('SELECT * FROM auth_attempts').all())).not.toContain(second);
    await attacked(h);
    expect((await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, '203.0.113.99', first)).ok).toBe(false);
    expect((await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, '203.0.113.99', second)).ok).toBe(true);
    await expect(h.accounts.trustDevice(999)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('a device expires after DEVICE_TTL_DAYS', async () => {
    const { DEVICE_TTL_DAYS } = await import('./service.js');
    const h = harness();
    const user = await registered(h);
    const device = await h.accounts.trustDevice(user.id);
    h.clock.advance(DEVICE_TTL_DAYS * 86_400_000);
    await attacked(h);
    expect((await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, '203.0.113.99', device)).ok).toBe(false);
  });
});

describe('edges', () => {
  it('register: losing the unique-index race answers like a taken e-mail; other insert errors propagate', async () => {
    const h = harness();
    const first = h.db.first.bind(h.db);
    type First = typeof first;
    let raced = false;
    (h.db as { first: First }).first = (async (sql: string, params?: readonly Primitive[]) => {
      if (raced && sql.startsWith('INSERT INTO users')) {
        raced = false;
        await first(sql, params); // the "other" request wins…
        throw new Error('UNIQUE constraint failed: users.email'); // …and ours hits the index
      }
      return first(sql, params);
    }) as First;
    raced = true;
    expect(errorOf(await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD })).code).toBe('conflict');
    (h.db as { first: First }).first = (async (sql: string, params?: readonly Primitive[]) => {
      if (sql.startsWith('INSERT INTO users')) throw new Error('disk full');
      return first(sql, params);
    }) as First;
    await expect(h.accounts.register({ email: 'bob@example.com', password: GOOD_PASSWORD })).rejects.toThrow('disk full');
  });

  it('memoryMailer.last and the unconfigured mailer', async () => {
    const { memoryMailer, unconfiguredMailer } = await import('./mailers.js');
    const m = memoryMailer();
    expect(m.last()).toBeUndefined();
    await m.send({ to: 'a@x.test', subject: 's', text: 't' });
    expect(m.last()?.to).toBe('a@x.test');
    expect(m.last('b@x.test')).toBeUndefined();

    const warnings: string[] = [];
    const logger = { debug() {}, info() {}, error() {}, warn: (msg: string, ctx?: Record<string, unknown>) => void warnings.push(`${msg} ${JSON.stringify(ctx ?? {})}`) };
    const r = await unconfiguredMailer(logger).send({ to: 'secret@x.test', subject: 'Reset', text: 'https://x/reset?token=abc' });
    expect(r).toMatchObject({ ok: false, error: { code: 'unavailable' } });
    expect(warnings.join()).not.toMatch(/secret@x.test|token=abc/);
  });
});
