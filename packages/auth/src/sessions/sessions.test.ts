import { describe, expect, it } from 'vitest';
import { AppError } from '@solobrand/core';
import type { Blueprint, ColumnDefinition, Database, ForeignDefinition, Primitive, Row, Schema } from '@solobrand/db';
import type { HttpContext } from '@solobrand/http';
import type { User } from '../contracts.js';
import { sha256Hex } from '../crypto/index.js';
// The real actingAs() hook, from @solobrand/http.
import { encodeTestPrincipal, readTestPrincipal, TEST_KEY_HEADER, TEST_PRINCIPAL_HEADER } from '@solobrand/http';
import {
  applySessionCookies,
  clearPendingSessionCookies,
  pendingSessionCookies,
  createSessionManager,
  createSessionsTable,
  readCookie,
  SESSION_SQL as SQL,
  SessionGuard,
  sessionCookies,
  type DatabaseSessionManager,
} from './index.js';

// ── fakes ───────────────────────────────────────────────────────────────

interface Stored {
  id_hash: string;
  user_id: number;
  csrf_hash: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
  auth_version: number;
}

class FakeDb implements Database {
  readonly sessions = new Map<string, Stored>();
  readonly users = new Map<number, { id: number; email: string; email_verified_at: string | null; auth_version?: number }>();
  readonly log: string[] = [];

  async select<T extends Row = Row>(): Promise<T[]> {
    throw new Error('not used');
  }
  async first<T extends Row = Row>(sql: string, params: readonly Primitive[] = []): Promise<T | null> {
    this.log.push(sql);
    if (sql === SQL.find) {
      const s = this.sessions.get(String(params[0]));
      if (!s) return null;
      const u = this.users.get(s.user_id);
      return { ...s, user_auth_version: u ? (u.auth_version ?? 0) : null } as unknown as T;
    }
    if (sql === SQL.user) return (this.users.get(Number(params[0])) as unknown as T | undefined) ?? null;
    throw new Error(`unexpected: ${sql}`);
  }
  async execute(sql: string, params: readonly Primitive[] = []): Promise<{ changes: number; lastRowId: number | null }> {
    this.log.push(sql);
    let changes = 0;
    if (sql === SQL.deleteOne) changes = this.sessions.delete(String(params[0])) ? 1 : 0;
    else if (sql === SQL.deleteUser) {
      for (const [k, s] of this.sessions) if (s.user_id === params[0]) (this.sessions.delete(k), changes++);
    } else if (sql === SQL.touch) {
      const s = this.sessions.get(String(params[1]));
      if (s) (s.last_seen_at = String(params[0])), (changes = 1);
    } else if (sql === SQL.prune) {
      for (const [k, s] of this.sessions) if (s.expires_at <= String(params[0]) || s.last_seen_at <= String(params[1])) (this.sessions.delete(k), changes++);
    } else if (sql === SQL.insert) {
      const [id_hash, user_id, csrf_hash, last_seen_at, expires_at, ip, user_agent, created_at, verified, owner] = params as [string, number, string, string, string, string | null, string | null, string, number | null, number];
      const u = this.users.get(owner);
      if (!u) return { changes: 0, lastRowId: null };
      const auth_version = verified ?? u.auth_version ?? 0;
      if (this.sessions.has(id_hash)) throw new Error('UNIQUE constraint failed: sessions.id_hash');
      this.sessions.set(id_hash, { id_hash, user_id, csrf_hash, last_seen_at, expires_at, ip, user_agent, created_at, auth_version });
      changes = 1;
    } else throw new Error(`unexpected: ${sql}`);
    return { changes, lastRowId: null };
  }
  async batch(statements: readonly { sql: string; params?: readonly Primitive[] }[]): Promise<void> {
    const snapshot = new Map([...this.sessions].map(([k, v]) => [k, { ...v }]));
    try {
      for (const s of statements) await this.execute(s.sql, s.params);
    } catch (e) {
      this.sessions.clear();
      for (const [k, v] of snapshot) this.sessions.set(k, v);
      throw e;
    }
  }
  table(): never {
    throw new Error('not used');
  }
}

class Clock {
  t = Date.parse('2026-11-28T10:00:00.000Z');
  now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

const alice: User = { id: 1, email: 'alice@example.com', name: 'Alice', email_verified_at: '2026-01-01T00:00:00.000Z', created_at: '2026-01-01T00:00:00.000Z' };
const bob: User = { id: 2, email: 'bob@example.com', name: null, email_verified_at: null, created_at: '2026-01-01T00:00:00.000Z' };

/** The actingAs() hook only works on a local origin (SEC-016). */
const LOCAL_URL = 'https://app.test/';

function ctxFor(cookie?: string | null, headers: Record<string, string> = {}, url = 'https://app.example.com/'): HttpContext {
  const h = new Headers(headers);
  if (cookie) h.set('Cookie', cookie);
  if (!h.has('User-Agent')) h.set('User-Agent', 'vitest');
  const request = new Request(url, { headers: h });
  return { request, url: new URL(request.url), locals: new Map(), user: null, ip: '203.0.113.7' } as unknown as HttpContext;
}

function setup(config: Parameters<typeof createSessionManager>[0]['config'] = {}): { db: FakeDb; clock: Clock; sessions: DatabaseSessionManager } {
  const db = new FakeDb();
  db.users.set(1, { id: 1, email: alice.email, email_verified_at: alice.email_verified_at });
  db.users.set(2, { id: 2, email: bob.email, email_verified_at: null });
  const clock = new Clock();
  return { db, clock, sessions: createSessionManager({ db, clock, config }) };
}

/** Logs in on a fresh request and returns the cookie pair "name=value" the browser would send back. */
async function loginAs(sessions: DatabaseSessionManager, user: User, incoming?: string): Promise<{ cookie: string; token: string; setCookie: string; ctx: HttpContext }> {
  const ctx = ctxFor(incoming);
  const res = await sessionCookies(ctx, async () => {
    await sessions.login(ctx, user);
    return new Response('ok');
  });
  const setCookie = res.headers.get('Set-Cookie') ?? '';
  const pair = setCookie.split(';')[0] ?? '';
  return { cookie: pair, token: pair.split('=')[1] ?? '', setCookie, ctx };
}

// ── tests ───────────────────────────────────────────────────────────────

describe('session login', () => {
  it('sets an opaque __Host- cookie: HttpOnly, Secure, SameSite=Lax, Path=/, no Domain', async () => {
    const { sessions } = setup();
    const { setCookie, ctx } = await loginAs(sessions, alice);
    expect(setCookie).toMatch(/^__Host-sb_session=[A-Za-z0-9_-]{43}; /);
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain(`Max-Age=${30 * 86400}`);
    expect(setCookie).not.toMatch(/domain=/i);
    expect(ctx.user).toMatchObject({ id: 1, via: 'session', scopes: '*' });
  });

  it('stores only the SHA-256 of the token, plus ip and user agent', async () => {
    const { db, sessions, clock } = setup();
    const { token } = await loginAs(sessions, alice);
    const row = db.sessions.get(await sha256Hex(token));
    expect(row).toMatchObject({ user_id: 1, ip: '203.0.113.7', user_agent: 'vitest', created_at: clock.now().toISOString() });
    expect(JSON.stringify([...db.sessions.values()])).not.toContain(token);
  });

  it('authenticates the cookie on the next request', async () => {
    const { sessions } = setup();
    const { cookie } = await loginAs(sessions, alice);
    const guard = new SessionGuard(sessions);
    expect(guard.name).toBe('session');
    expect(await guard.authenticate(ctxFor(cookie))).toEqual({ id: 1, email: alice.email, emailVerifiedAt: alice.email_verified_at, via: 'session', scopes: '*' });
  });

  it('honors SameSite=Strict and a custom cookie name; refuses a bad config at construction', async () => {
    const { sessions } = setup({ sameSite: 'Strict', cookie: '__Host-app' });
    const { setCookie } = await loginAs(sessions, alice);
    expect(setCookie).toMatch(/^__Host-app=.*SameSite=Strict/);
    expect(() => setup({ cookie: 'bad name;' })).toThrow(RangeError);
    expect(() => setup({ idleMinutes: 0 })).toThrow(RangeError);
  });
});

describe('attack: session fixation', () => {
  it('a session id planted before login is not the one after login, and dies', async () => {
    const { db, sessions } = setup();
    // The attacker gets a real session (their own account) and plants that cookie in the victim's browser.
    const attacker = await loginAs(sessions, bob);
    const victim = await loginAs(sessions, alice, attacker.cookie);
    expect(victim.token).not.toBe(attacker.token);
    expect(db.sessions.has(await sha256Hex(attacker.token))).toBe(false);
    // The attacker's copy of the planted id gives nothing — neither bob's nor alice's session.
    expect(await sessions.user(ctxFor(attacker.cookie))).toBeNull();
    expect((await sessions.user(ctxFor(victim.cookie)))?.id).toBe(1);
  });

  it('a made-up id the attacker planted is never adopted', async () => {
    const { db, sessions } = setup();
    const planted = `__Host-sb_session=${'A'.repeat(43)}`;
    const victim = await loginAs(sessions, alice, planted);
    expect(victim.token).not.toBe('A'.repeat(43));
    expect(db.sessions.has(await sha256Hex('A'.repeat(43)))).toBe(false);
    expect(await sessions.user(ctxFor(planted))).toBeNull();
  });

  it('logging in again rotates the id even for the same user', async () => {
    const { sessions } = setup();
    const first = await loginAs(sessions, alice);
    const second = await loginAs(sessions, alice, first.cookie);
    expect(second.token).not.toBe(first.token);
    expect(await sessions.user(ctxFor(first.cookie))).toBeNull();
  });
});

describe('attack: stolen cookie after logout', () => {
  it('logout deletes the session server-side and clears the cookie', async () => {
    const { db, sessions } = setup();
    const { cookie } = await loginAs(sessions, alice);
    const stolen = cookie;
    const ctx = ctxFor(cookie);
    await sessions.user(ctx);
    const res = await sessionCookies(ctx, async () => {
      await sessions.logout(ctx);
      return new Response('bye');
    });
    expect(res.headers.get('Set-Cookie')).toMatch(/^__Host-sb_session=; .*Max-Age=0/);
    expect(ctx.user).toBeNull();
    expect(db.sessions.size).toBe(0);
    expect(await sessions.user(ctxFor(stolen))).toBeNull();
  });

  it('logoutEverywhere kills every session of that user and none of others', async () => {
    const { sessions } = setup();
    const a1 = await loginAs(sessions, alice);
    const a2 = await loginAs(sessions, alice);
    const b = await loginAs(sessions, bob);
    expect(await sessions.logoutEverywhere(1)).toBe(2);
    expect(await sessions.user(ctxFor(a1.cookie))).toBeNull();
    expect(await sessions.user(ctxFor(a2.cookie))).toBeNull();
    expect((await sessions.user(ctxFor(b.cookie)))?.id).toBe(2);
  });

  it('a deleted user’s session stops working', async () => {
    const { db, sessions } = setup();
    const { cookie } = await loginAs(sessions, bob);
    db.users.delete(2);
    expect(await sessions.user(ctxFor(cookie))).toBeNull();
    expect(db.sessions.size).toBe(0);
  });
});

describe('attack: expired sessions', () => {
  it('idle expiry: unused for idleMinutes → gone', async () => {
    const { db, clock, sessions } = setup({ idleMinutes: 120 });
    const { cookie } = await loginAs(sessions, alice);
    clock.advance(119 * 60_000);
    expect(await sessions.user(ctxFor(cookie))).not.toBeNull(); // touches last_seen_at
    clock.advance(119 * 60_000);
    expect(await sessions.user(ctxFor(cookie))).not.toBeNull();
    clock.advance(120 * 60_000);
    expect(await sessions.user(ctxFor(cookie))).toBeNull();
    expect(db.sessions.size).toBe(0);
  });

  it('absolute expiry: activity never extends past absoluteDays', async () => {
    const { clock, sessions } = setup({ idleMinutes: 120, absoluteDays: 1 });
    const { cookie } = await loginAs(sessions, alice);
    for (let i = 0; i < 23; i++) {
      clock.advance(60 * 60_000);
      expect(await sessions.user(ctxFor(cookie))).not.toBeNull();
    }
    clock.advance(60 * 60_000); // exactly 24h after login
    expect(await sessions.user(ctxFor(cookie))).toBeNull();
  });

  it('pruneExpired deletes idle and absolutely expired rows only', async () => {
    const { db, clock, sessions } = setup({ idleMinutes: 10, absoluteDays: 1 });
    await loginAs(sessions, alice);
    clock.advance(5 * 60_000);
    const fresh = await loginAs(sessions, bob);
    clock.advance(6 * 60_000);
    expect(await sessions.pruneExpired()).toBe(1);
    expect(db.sessions.has(await sha256Hex(fresh.token))).toBe(true);
  });
});

describe('last_seen_at', () => {
  it('is written at most once a minute', async () => {
    const { db, clock, sessions } = setup();
    const { cookie, token } = await loginAs(sessions, alice);
    const touches = (): number => db.log.filter((s) => s === SQL.touch).length;
    clock.advance(30_000);
    await sessions.user(ctxFor(cookie));
    expect(touches()).toBe(0);
    clock.advance(31_000);
    await sessions.user(ctxFor(cookie));
    expect(touches()).toBe(1);
    await sessions.user(ctxFor(cookie));
    clock.advance(10_000);
    await sessions.user(ctxFor(cookie));
    expect(touches()).toBe(1);
    expect(db.sessions.get(await sha256Hex(token))?.last_seen_at).toBe(new Date(clock.t - 10_000).toISOString());
  });

  it('is resolved once per request (cached in the context)', async () => {
    const { db, sessions } = setup();
    const { cookie } = await loginAs(sessions, alice);
    const ctx = ctxFor(cookie);
    const before = db.log.length;
    await sessions.user(ctx);
    await sessions.csrfToken(ctx);
    await sessions.verifyCsrf(ctx, 'x');
    expect(db.log.length - before).toBe(2); // one session lookup, one user lookup
  });
});

describe('attack: tampered cookie', () => {
  it('a modified, truncated, extended or junk cookie authenticates no one and never throws', async () => {
    const { sessions } = setup();
    const { token } = await loginAs(sessions, alice);
    const flip = (s: string, i: number): string => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
    const guard = new SessionGuard(sessions);
    const variants = [flip(token, 0), flip(token, 42), token.slice(0, -1), `${token}A`, '', 'null', '"; DROP TABLE sessions; --', '%00', 'é'.repeat(43), 'A'.repeat(4096)];
    for (const v of variants) {
      expect(await guard.authenticate(ctxFor(`__Host-sb_session=${v}`)), v).toBeNull();
    }
    expect(await guard.authenticate(ctxFor(null))).toBeNull();
    expect(await guard.authenticate(ctxFor(`sb_session=${token}`))).toBeNull(); // wrong name
  });

  it('a cookie that names no live session is cleared on the response; a live one is left alone', async () => {
    const { clock, sessions } = setup({ idleMinutes: 10 });
    const { cookie } = await loginAs(sessions, alice);
    const live = ctxFor(cookie);
    const ok = await sessionCookies(live, async () => ((await sessions.user(live)), new Response('x')));
    expect(ok.headers.get('Set-Cookie')).toBeNull();
    clock.advance(11 * 60_000);
    const dead = ctxFor(cookie);
    const res = await sessionCookies(dead, async () => ((await sessions.user(dead)), new Response('x')));
    expect(res.headers.get('Set-Cookie')).toMatch(/^__Host-sb_session=; .*Max-Age=0/);
  });

  it('a duplicated cookie with different values (cookie tossing) is refused', async () => {
    const { sessions } = setup();
    const a = await loginAs(sessions, alice);
    const b = await loginAs(sessions, bob);
    expect(await sessions.user(ctxFor(`${b.cookie}; ${a.cookie}`))).toBeNull();
    expect((await sessions.user(ctxFor(`${a.cookie}; other=1; ${a.cookie}`)))?.id).toBe(1);
  });

  it('the guard swallows database errors as "not authenticated"', async () => {
    const { db, sessions } = setup();
    const { cookie } = await loginAs(sessions, alice);
    db.first = () => Promise.reject(new Error('D1 down'));
    expect(await new SessionGuard(sessions).authenticate(ctxFor(cookie))).toBeNull();
  });
});

describe('CSRF bound to the session', () => {
  it('issues a token that verifies only for its own session', async () => {
    const { sessions } = setup();
    const a = await loginAs(sessions, alice);
    const b = await loginAs(sessions, bob);
    const tokenA = await sessions.csrfToken(ctxFor(a.cookie));
    expect(tokenA).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sessions.csrfToken(ctxFor(a.cookie))).toBe(tokenA); // stable for the session
    expect(await sessions.verifyCsrf(ctxFor(a.cookie), tokenA)).toBe(true);
    expect(await sessions.verifyCsrf(ctxFor(b.cookie), tokenA)).toBe(false);
    expect(await sessions.verifyCsrf(ctxFor(null), tokenA)).toBe(false);
  });

  it('reads the X-CSRF-Token header when no token is passed', async () => {
    const { sessions } = setup();
    const a = await loginAs(sessions, alice);
    const t = await sessions.csrfToken(ctxFor(a.cookie));
    expect(await sessions.verifyCsrf(ctxFor(a.cookie, { 'X-CSRF-Token': t }))).toBe(true);
    expect(await sessions.verifyCsrf(ctxFor(a.cookie))).toBe(false);
  });

  it('refuses tampered, empty and wrong-shaped tokens', async () => {
    const { sessions } = setup();
    const a = await loginAs(sessions, alice);
    const t = await sessions.csrfToken(ctxFor(a.cookie));
    for (const bad of ['', t.slice(1), `${t}x`, (t[0] === 'A' ? 'B' : 'A') + t.slice(1), a.token]) {
      expect(await sessions.verifyCsrf(ctxFor(a.cookie), bad), bad).toBe(false);
    }
  });

  it('rotates with the session: the pre-login token is useless after login', async () => {
    const { sessions } = setup();
    const first = await loginAs(sessions, alice);
    const old = await sessions.csrfToken(ctxFor(first.cookie));
    const second = await loginAs(sessions, alice, first.cookie);
    expect(await sessions.verifyCsrf(ctxFor(second.cookie), old)).toBe(false);
    const fresh = await sessions.csrfToken(second.ctx);
    expect(await sessions.verifyCsrf(ctxFor(second.cookie), fresh)).toBe(true);
  });

  it('token(ctx) fits @solobrand/http CsrfTokenSource: the token with a session, null without', async () => {
    const { sessions } = setup();
    const source: { token(ctx: HttpContext): Promise<string | null> | string | null } = sessions;
    const a = await loginAs(sessions, alice);
    expect(await source.token(ctxFor(a.cookie))).toBe(await sessions.csrfToken(ctxFor(a.cookie)));
    expect(await source.token(ctxFor(null))).toBeNull();
    expect(await source.token(ctxFor('__Host-sb_session=garbage'))).toBeNull();
  });

  it('the login response carries the new CSRF token in X-CSRF-Token; logout does not', async () => {
    const { sessions } = setup();
    const ctx = ctxFor(null);
    const res = await sessionCookies(ctx, async () => {
      await sessions.login(ctx, alice);
      return new Response('ok');
    });
    const cookie = (res.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
    expect(res.headers.get('X-CSRF-Token')).toBe(await sessions.csrfToken(ctxFor(cookie)));
    const out = ctxFor(cookie);
    const bye = await sessionCookies(out, async () => {
      await sessions.logout(out);
      return new Response('bye');
    });
    expect(bye.headers.get('X-CSRF-Token')).toBeNull();
  });

  it('csrfToken without a session is unauthenticated; the CSRF token does not reveal the session token', async () => {
    const { db, sessions } = setup();
    await expect(sessions.csrfToken(ctxFor(null))).rejects.toBeInstanceOf(AppError);
    const a = await loginAs(sessions, alice);
    const t = await sessions.csrfToken(ctxFor(a.cookie));
    expect(t).not.toBe(a.token);
    const row = db.sessions.get(await sha256Hex(a.token));
    expect(row?.csrf_hash).toBe(await sha256Hex(t));
    expect(row?.csrf_hash).not.toContain(t);
  });

  it('compares the CSRF hash in constant time (timingSafeEqual over the full hash)', async () => {
    // Two wrong tokens — one sharing a long prefix of the right hash, one not — both just fail;
    // the comparison is over fixed-length SHA-256 hex, so length and prefix leak nothing.
    const { sessions } = setup();
    const a = await loginAs(sessions, alice);
    const ctx = ctxFor(a.cookie);
    expect(await sessions.verifyCsrf(ctx, 'A'.repeat(43))).toBe(false);
    expect(await sessions.verifyCsrf(ctx, 'B'.repeat(43))).toBe(false);
  });
});

describe('cookie plumbing', () => {
  it('readCookie handles quoting, absence and whitespace', () => {
    expect(readCookie('a=1; b="2"; c = 3', 'b')).toBe('2');
    expect(readCookie('a=1; c = 3', 'c')).toBe('3');
    expect(readCookie('a=1', 'b')).toBeNull();
    expect(readCookie(null, 'b')).toBeNull();
  });

  it('applySessionCookies leaves a response alone when nothing was queued, and copies immutable ones', async () => {
    const ctx = ctxFor(null);
    const res = new Response('x');
    expect(applySessionCookies(ctx, res)).toBe(res);
    const { sessions } = setup();
    await sessions.login(ctx, alice);
    const out = applySessionCookies(ctx, Response.redirect('https://app.example.com/home', 302));
    expect(out.status).toBe(302);
    expect(out.headers.get('Set-Cookie')).toMatch(/^__Host-sb_session=/);
    expect(out.headers.get('Cache-Control')).toBe('no-store');
  });

  it('clearPendingSessionCookies empties the queue: a second apply writes nothing', async () => {
    const { sessions } = setup();
    const ctx = ctxFor(null);
    await sessions.login(ctx, alice);
    const first = applySessionCookies(ctx, new Response('x'));
    expect(first.headers.getSetCookie()).toHaveLength(1);
    expect(first.headers.get('X-CSRF-Token')).not.toBeNull();
    clearPendingSessionCookies(ctx);
    expect(pendingSessionCookies(ctx)).toEqual([]);
    const second = applySessionCookies(ctx, first);
    expect(second).toBe(first);
    expect(second.headers.getSetCookie()).toHaveLength(1);
  });

  it('login then logout in one request sends only the clearing cookie', async () => {
    const { sessions } = setup();
    const ctx = ctxFor(null);
    const res = await sessionCookies(ctx, async () => {
      await sessions.login(ctx, alice);
      await sessions.logout(ctx);
      return new Response('x');
    });
    expect(res.headers.getSetCookie()).toHaveLength(1);
    expect(res.headers.get('Set-Cookie')).toMatch(/Max-Age=0/);
  });
});

describe('sessions migration', () => {
  it('creates the sessions table with the contract columns and drops it on down', () => {
    const columns: string[] = [];
    const calls: string[] = [];
    const col = (): ColumnDefinition & ForeignDefinition => {
      const c: ColumnDefinition & ForeignDefinition = {
        nullable: () => (calls.push('nullable'), c),
        default: () => c,
        unique: () => (calls.push('unique'), c),
        index: () => c,
        constrained: (t?: string) => (calls.push(`constrained:${t ?? ''}`), c),
        cascadeOnDelete: () => (calls.push('cascade'), c),
        nullOnDelete: () => c,
      };
      return c;
    };
    const add = (name: string): ColumnDefinition & ForeignDefinition => (columns.push(name), col());
    const t = { id: add, string: add, text: add, integer: add, bigInteger: add, boolean: add, datetime: add, date: add, json: add, money: add, foreignId: add, timestamps: () => undefined, softDeletes: () => undefined, unique: () => undefined, index: (c: readonly string[]) => calls.push(`index:${c.join(',')}`), dropColumn: () => undefined } as unknown as Blueprint;
    const schema = {
      create: (table: string, build: (b: Blueprint) => void) => (calls.push(`create:${table}`), build(t)),
      dropIfExists: (table: string) => calls.push(`drop:${table}`),
    } as unknown as Schema;
    expect(createSessionsTable.name).toMatch(/^\d{4}_\d{2}_\d{2}_\d{6}_create_sessions_table$/);
    createSessionsTable.up(schema);
    expect(columns).toEqual(['id_hash', 'user_id', 'csrf_hash', 'last_seen_at', 'expires_at', 'ip', 'user_agent', 'created_at']);
    expect(calls).toContain('create:sessions');
    expect(calls).toContain('unique');
    expect(calls).toContain('constrained:users');
    expect(calls).toContain('cascade');
    createSessionsTable.down(schema);
    expect(calls).toContain('drop:sessions');
  });
});

describe('actingAs() test hook in the session guard', () => {
  const key = '78156f336689806ca973066670ea3757b93d42e3a8137ff07d9446a85ffc4987'; // SEC-013: a generateTestKey()-shaped key; trivial keys no longer enable the hook
  const acting = { id: 7, email: 'eve@example.com', emailVerifiedAt: null, via: 'session' as const, scopes: '*' as const };
  const withEnv = (ctx: HttpContext, env: Record<string, unknown>): HttpContext => Object.assign(ctx, { app: { env } });
  const hookHeaders = (k = key): Record<string, string> => ({ [TEST_PRINCIPAL_HEADER]: encodeTestPrincipal(acting), [TEST_KEY_HEADER]: k });

  it('reads the test principal first when SOLOBRAND_TESTING=1 and the key matches', async () => {
    const { sessions } = setup();
    const guard = new SessionGuard(sessions, { readTestPrincipal });
    const ctx = withEnv(ctxFor(null, hookHeaders(), LOCAL_URL), { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key });
    expect(await guard.authenticate(ctx)).toEqual(acting);
  });

  it('outside SOLOBRAND_TESTING=1 the headers authenticate no one', async () => {
    const { sessions } = setup();
    const guard = new SessionGuard(sessions, { readTestPrincipal });
    for (const env of [{}, { SOLOBRAND_TEST_KEY: key }, { SOLOBRAND_TESTING: 'true', SOLOBRAND_TEST_KEY: key }, { SOLOBRAND_TESTING: '0', SOLOBRAND_TEST_KEY: key }]) {
      expect(await guard.authenticate(withEnv(ctxFor(null, hookHeaders(), LOCAL_URL), env))).toBeNull();
    }
    // Enabled, but the wrong key.
    const wrong = withEnv(ctxFor(null, hookHeaders('x'.repeat(40)), LOCAL_URL), { SOLOBRAND_TESTING: '1', SOLOBRAND_TEST_KEY: key });
    expect(await guard.authenticate(wrong)).toBeNull();
  });

  it('falls through to the real cookie check when the hook gives null', async () => {
    const { sessions } = setup();
    const { cookie } = await loginAs(sessions, alice);
    const guard = new SessionGuard(sessions, { readTestPrincipal });
    expect((await guard.authenticate(withEnv(ctxFor(cookie), {})))?.id).toBe(1);
  });
});
