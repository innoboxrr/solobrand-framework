/**
 * Regression tests for the independent audit of 2026-11-28 (security/AUDIT-2026-11-28.md,
 * AUD-23 … AUD-30, service and session level). Each one fails with the fix reverted.
 *
 * The races run over `withLatency` (a real async pause around every statement, like a D1
 * round trip) and are started together with `Promise.all`; `GatedHasher` holds a
 * password check mid-flight, so the interleaving that hurts happens every time.
 */
import { describe, expect, it } from 'vitest';
import type { HttpContext } from '@solobrand/http';
import { createSessionManager, pendingSessionCookies, type DatabaseSessionManager } from '../sessions/index.js';
import { Throttle } from '../throttle/index.js';
import { pruneAuthTables } from '../prune.js';
import { GOOD_PASSWORD, GatedHasher, harness, sqliteDb, tokenFromMail, withLatency, type DbCall, type Harness, type TestDb } from './fixtures.test.js';

const NEW_PASSWORD = 'a brand new passphrase 42';
const ATTACKER_PASSWORD = 'the attackers own passphrase';
const IP = '203.0.113.50';
const COOKIE = '__Host-sb_session';

function ctxFor(cookie: string | null = null): HttpContext {
  const headers = new Headers({ 'User-Agent': 'vitest' });
  if (cookie !== null) headers.set('Cookie', cookie);
  const request = new Request('https://app.example.com/', { headers });
  return { request, url: new URL(request.url), locals: new Map(), user: null, ip: IP } as unknown as HttpContext;
}

/** The `name=value` of the session cookie a login queued on `ctx`. */
function sessionCookieOf(ctx: HttpContext): string {
  const line = pendingSessionCookies(ctx).find((c) => c.startsWith(`${COOKIE}=`));
  if (line === undefined) throw new Error('no session cookie queued');
  return line.split(';')[0] ?? '';
}

interface Race {
  readonly h: Harness;
  readonly db: TestDb & { readonly calls: DbCall[] };
  readonly hasher: GatedHasher;
  readonly sessions: DatabaseSessionManager;
  readonly userId: number;
  readonly resetToken: string;
}

async function race(): Promise<Race> {
  const db = withLatency(sqliteDb());
  const hasher = new GatedHasher();
  const h = harness({ hasher, db });
  const reg = await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
  if (!reg.ok) throw new Error('register failed');
  await h.accounts.requestPasswordReset('ana@example.com');
  const resetToken = tokenFromMail(h.mailer, 'ana@example.com');
  return { h, db, hasher, sessions: createSessionManager({ db, clock: h.clock }), userId: reg.value.id, resetToken };
}

const currentHash = (db: TestDb): string => String((db.raw.prepare('SELECT password_hash FROM users WHERE id = 1').get() as { password_hash: string }).password_hash);
const trustRowExists = (db: TestDb, key: string): boolean => db.raw.prepare('SELECT 1 AS x FROM auth_attempts WHERE key = ?').get(key) !== undefined;

describe('AUD-23: a credential change beats a login that is still in flight', () => {
  it('a login that verified the OLD password and lands after the reset gets no usable session and trusts no device', async () => {
    const r = await race();
    const gate = r.hasher.hold(GOOD_PASSWORD);
    const ctx = ctxFor();
    const [login] = await Promise.all([
      (async () => {
        const result = await r.h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, IP, null);
        if (!result.ok) throw new Error('the old password was right when it was checked');
        await r.sessions.login(ctx, result.value); // the INSERT reaches the db after the reset's DELETE
        return { device: await r.h.accounts.trustDevice(result.value, null) };
      })(),
      (async () => {
        await gate.entered;
        expect((await r.h.accounts.resetPassword(r.resetToken, NEW_PASSWORD)).ok).toBe(true);
        gate.release();
      })(),
    ]);

    // The row exists (it was inserted after the reset), but it is dead…
    expect(r.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 1 });
    expect(await r.sessions.user(ctxFor(sessionCookieOf(ctx)))).toBeNull();
    // …and removed on first sight.
    expect(r.db.raw.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    // The device is trusted for the hash that login checked, never for the new one.
    expect(trustRowExists(r.db, await Throttle.key('device', 'ana@example.com', currentHash(r.db), login.device))).toBe(false);
    expect(trustRowExists(r.db, await Throttle.key('device', 'ana@example.com', 'fake$' + GOOD_PASSWORD, login.device))).toBe(true);

    // Control: a login with the new password gets a session that works.
    const fresh = await r.h.accounts.attemptFrom('ana@example.com', NEW_PASSWORD, IP, null);
    if (!fresh.ok) throw new Error('new password refused');
    const ctx2 = ctxFor();
    await r.sessions.login(ctx2, fresh.value);
    expect((await r.sessions.user(ctxFor(sessionCookieOf(ctx2))))?.id).toBe(r.userId);
  });

  it('a session of any version but the current one is refused, however it got there', async () => {
    const r = await race();
    const ok = await r.h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, IP, null);
    if (!ok.ok) throw new Error('login failed');
    const ctx = ctxFor();
    await r.sessions.login(ctx, ok.value);
    const cookie = sessionCookieOf(ctx);
    expect((await r.sessions.user(ctxFor(cookie)))?.id).toBe(r.userId);
    r.db.raw.prepare('UPDATE users SET auth_version = auth_version + 1').run(); // a credential change elsewhere
    expect(await r.sessions.user(ctxFor(cookie))).toBeNull();
  });

  it('a password change that verified the old password loses to a reset that landed meanwhile', async () => {
    const r = await race();
    const gate = r.hasher.hold(GOOD_PASSWORD);
    const [changed] = await Promise.all([
      r.h.accounts.changePassword(r.userId, GOOD_PASSWORD, ATTACKER_PASSWORD),
      (async () => {
        await gate.entered;
        expect((await r.h.accounts.resetPassword(r.resetToken, NEW_PASSWORD)).ok).toBe(true);
        gate.release();
      })(),
    ]);
    expect(changed.ok).toBe(false);
    expect((await r.h.accounts.attemptFrom('ana@example.com', NEW_PASSWORD, IP, null)).ok).toBe(true);
    expect((await r.h.accounts.attemptFrom('ana@example.com', ATTACKER_PASSWORD, '198.51.100.1', null)).ok).toBe(false);
  });

  it('a re-hash on login never overwrites a reset that landed after the check', async () => {
    const r = await race();
    r.db.raw.prepare("UPDATE users SET password_hash = 'weak$' || ? WHERE id = ?").run(GOOD_PASSWORD, r.userId);
    const gate = r.hasher.hold(GOOD_PASSWORD);
    const [login] = await Promise.all([
      r.h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, IP, null),
      (async () => {
        await gate.entered;
        expect((await r.h.accounts.resetPassword(r.resetToken, NEW_PASSWORD)).ok).toBe(true);
        gate.release();
      })(),
    ]);
    expect(login.ok).toBe(false);
    expect(currentHash(r.db)).toBe(`fake$${NEW_PASSWORD}`);
    expect((await r.h.accounts.attemptFrom('ana@example.com', NEW_PASSWORD, '198.51.100.2', null)).ok).toBe(true);
  });

  it('a password change bumps the version in the same batch as the hash', async () => {
    const r = await race();
    const before = r.db.raw.prepare('SELECT auth_version AS v FROM users').get() as { v: number };
    expect((await r.h.accounts.changePassword(r.userId, GOOD_PASSWORD, NEW_PASSWORD)).ok).toBe(true);
    expect(r.db.raw.prepare('SELECT auth_version AS v FROM users').get()).toEqual({ v: before.v + 1 });
    expect(r.db.calls.some((c) => c.kind === 'batch' && c.sql.includes('auth_version = auth_version + 1') && c.sql.includes('DELETE FROM sessions'))).toBe(true);
  });
});

describe('AUD-25: every mail throttle counts first', () => {
  it('30 concurrent forgot-password requests send exactly maxAttempts mails', async () => {
    const db = withLatency(sqliteDb());
    const h = harness({ db });
    await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    h.mailer.sent.length = 0;
    await Promise.all(Array.from({ length: 30 }, () => h.accounts.requestPasswordReset('ana@example.com')));
    expect(h.mailer.sent).toHaveLength(5);
  });

  it('30 concurrent verification resends send at most maxAttempts mails (the register one included)', async () => {
    const db = withLatency(sqliteDb());
    const h = harness({ db });
    const reg = await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    if (!reg.ok) throw new Error('register failed');
    await Promise.all(Array.from({ length: 30 }, () => h.accounts.sendVerification(reg.value.id)));
    expect(h.mailer.sent).toHaveLength(5);
  });

  it('30 concurrent registers of a taken address mail its owner once', async () => {
    const db = withLatency(sqliteDb());
    const h = harness({ db });
    await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    h.mailer.sent.length = 0;
    await Promise.all(Array.from({ length: 30 }, () => h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD })));
    expect(h.mailer.sent).toHaveLength(1);
  });
});

describe('AUD-26: a known device spends only its own budget', () => {
  it('someone on the owner NAT burns the e-mail+IP and the IP budgets; the owner browser still gets in', async () => {
    const h = harness();
    await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    const first = await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, IP, null);
    if (!first.ok) throw new Error('login failed');
    const device = await h.accounts.trustDevice(first.value, null);

    // The neighbour on the same address: the pair for ana, then the address itself.
    for (let i = 0; i < 6; i++) await h.accounts.attemptFrom('ana@example.com', `guess ${i}`, IP, null);
    for (let i = 0; i < 60; i++) await h.accounts.attemptFrom(`victim${i}@example.com`, 'guess', IP, null);
    expect((await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, IP, null)).ok).toBe(false); // a stranger is capped

    const owner = await h.accounts.attemptFrom('ana@example.com', GOOD_PASSWORD, IP, device);
    expect(owner.ok).toBe(true);
  });
});

describe('AUD-30: the two branches cost the same', () => {
  it('login: unknown e-mail, wrong password, with and without a (foreign) device token — the same statements', async () => {
    const db = withLatency(sqliteDb(), { maxMs: 0 });
    const h = harness({ db });
    await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    await h.accounts.register({ email: 'bob@example.com', password: GOOD_PASSWORD });
    const bob = await h.accounts.attemptFrom('bob@example.com', GOOD_PASSWORD, '198.51.100.9', null);
    if (!bob.ok) throw new Error('login failed');
    const bobsDevice = await h.accounts.trustDevice(bob.value, null);

    const trace = async (email: string, device: string | null, ip: string): Promise<string[]> => {
      const start = db.calls.length;
      expect((await h.accounts.attemptFrom(email, 'wrong password', ip, device)).ok).toBe(false);
      return db.calls.slice(start).map((c) => `${c.kind} ${c.sql}`);
    };
    const unknownBare = await trace('nobody@example.com', null, '192.0.2.1');
    const unknownDevice = await trace('nobody@example.com', bobsDevice, '192.0.2.2');
    const knownBare = await trace('ana@example.com', null, '192.0.2.3');
    const knownDevice = await trace('ana@example.com', bobsDevice, '192.0.2.4');
    expect(unknownDevice).toEqual(unknownBare);
    expect(knownBare).toEqual(unknownBare);
    expect(knownDevice).toEqual(unknownBare);
    expect(unknownBare.filter((s) => s.includes('FROM auth_attempts WHERE key'))).toHaveLength(2); // the device lookup + the lockout count
  });

  it('register: new and taken do the same database work before answering and mail after, exactly once each', async () => {
    const db = withLatency(sqliteDb(), { maxMs: 0 });
    const h = harness({ db });
    await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    h.mailer.sent.length = 0;

    const run = async (email: string): Promise<{ kinds: string[]; deferred: (() => Promise<void>)[] }> => {
      const deferred: (() => Promise<void>)[] = [];
      const start = db.calls.length;
      await h.accounts.registerDeferred({ email, password: GOOD_PASSWORD }, (work) => void deferred.push(work));
      return { kinds: db.calls.slice(start).map((c) => c.kind), deferred };
    };
    const taken = await run('ana@example.com');
    const fresh = await run('new@example.com');
    expect(fresh.kinds).toEqual(taken.kinds);
    expect(h.mailer.sent).toHaveLength(0); // nothing was mailed before the answer
    expect(taken.deferred).toHaveLength(1);
    expect(fresh.deferred).toHaveLength(1);
    for (const work of [...taken.deferred, ...fresh.deferred]) await work();
    expect(h.mailer.sent.map((m) => m.to).sort()).toEqual(['ana@example.com', 'new@example.com']);
  });
});

describe('AUD-24: per-source budget of the account flows', () => {
  it('limitFlow refuses past maxAttempts x 4 per address and per flow; another address or flow is unaffected', async () => {
    const h = harness();
    for (let i = 0; i < 20; i++) expect((await h.accounts.limitFlow('register', '203.0.113.7')).ok).toBe(true);
    const refused = await h.accounts.limitFlow('register', '203.0.113.7');
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toMatchObject({ code: 'rate_limited', params: { retryAfter: 900 } });
    expect((await h.accounts.limitFlow('register', '203.0.113.8')).ok).toBe(true);
    expect((await h.accounts.limitFlow('forgot-password', '203.0.113.7')).ok).toBe(true);
    // IPv6: the whole /64 is one source.
    for (let i = 0; i < 20; i++) await h.accounts.limitFlow('reset-password', `2001:db8:1:2::${i.toString(16)}`);
    expect((await h.accounts.limitFlow('reset-password', '2001:db8:1:2::ffff')).ok).toBe(false);
    // No address: one shared bucket, still limited.
    for (let i = 0; i < 20; i++) await h.accounts.limitFlow('verification-resend', null);
    expect((await h.accounts.limitFlow('verification-resend', null)).ok).toBe(false);
  });

  it('30 concurrent requests from one address: exactly the budget passes', async () => {
    const db = withLatency(sqliteDb());
    const h = harness({ db });
    const results = await Promise.all(Array.from({ length: 30 }, () => h.accounts.limitFlow('register', IP)));
    expect(results.filter((x) => x.ok)).toHaveLength(20);
  });
});

describe('AUD-29: prune', () => {
  it('deletes idle, expired and stale-version sessions, ended throttle windows and spent links — and nothing live', async () => {
    const h = harness();
    const reg = await h.accounts.register({ email: 'ana@example.com', password: GOOD_PASSWORD });
    if (!reg.ok) throw new Error('register failed');
    const raw = h.db.raw;
    const now = h.clock.now().getTime();
    const at = (ms: number): string => new Date(now + ms).toISOString();
    const insertSession = raw.prepare('INSERT INTO sessions (id_hash, user_id, last_seen_at, expires_at, auth_version) VALUES (?, 1, ?, ?, ?)');
    insertSession.run('live', at(-60_000), at(86_400_000), 0);
    insertSession.run('expired', at(-60_000), at(-1), 0);
    insertSession.run('idle', at(-121 * 60_000), at(86_400_000), 0);
    insertSession.run('stale', at(-60_000), at(86_400_000), 7);
    raw.prepare('DELETE FROM auth_attempts').run();
    raw.prepare('INSERT INTO auth_attempts (key, attempts, reset_at) VALUES (?, 3, ?)').run('ended', at(-1));
    raw.prepare('INSERT INTO auth_attempts (key, attempts, reset_at) VALUES (?, 3, ?)').run('open', at(60_000));
    raw.prepare('DELETE FROM email_verifications').run();
    const insertLink = raw.prepare("INSERT INTO email_verifications (token_hash, user_id, expires_at, used_at, created_at) VALUES (?, 1, ?, ?, 'x')");
    insertLink.run('used', at(60_000), at(-5));
    insertLink.run('old', at(-1), null);
    insertLink.run('fresh', at(60_000), null);
    raw.prepare("INSERT INTO password_resets (token_hash, user_id, expires_at, used_at, created_at) VALUES ('r-old', 1, ?, NULL, 'x')").run(at(-1));

    expect(await pruneAuthTables(h.db, { clock: h.clock, config: { session: { cookie: COOKIE, idleMinutes: 120, absoluteDays: 30, sameSite: 'Lax' } } })).toEqual({
      sessions: 3,
      attempts: 1,
      links: 3,
      oauth: 0,
    });
    expect(raw.prepare('SELECT id_hash FROM sessions').all()).toEqual([{ id_hash: 'live' }]);
    expect(raw.prepare('SELECT key FROM auth_attempts').all()).toEqual([{ key: 'open' }]);
    expect(raw.prepare('SELECT token_hash FROM email_verifications').all()).toEqual([{ token_hash: 'fresh' }]);
  });
});
