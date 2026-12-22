/**
 * Cookie sessions over the Database contract.
 *
 * - The cookie carries an opaque random token (32 bytes, base64url). The
 *   database stores only SHA-256(token) in `id_hash`: a leaked table logs no one in.
 * - Idle expiry (`last_seen_at` + idleMinutes) and absolute expiry (`expires_at`,
 *   fixed at login, never extended).
 * - `login` ROTATES: whatever session id came in is deleted and a fresh one is
 *   issued, so an id planted before login is worthless after it (no fixation).
 * - `last_seen_at` is written at most once a minute per session.
 * - The CSRF token is HMAC-SHA256(session token, "solobrand.csrf.v1"): bound to
 *   the session, rotated with it, and stored only as SHA-256 in `csrf_hash`.
 * - Each row carries the credential version its login verified (AUD-23,
 *   `credential.ts`); a session whose version is not the account's current
 *   `users.auth_version` is dead, so a login that checked the old password and
 *   lands after a reset or a password change never gets a usable session.
 */
import { AppError } from '@solobrand/core';
import type { Database, Primitive } from '@solobrand/db';
import type { HttpContext, Middleware, Principal } from '@solobrand/http';
import type { AuthConfig, SessionManager, User } from '../contracts.js';
import { base64UrlEncode, randomToken, sha256Hex, timingSafeEqual } from '../crypto/index.js';
import { assertCookieName, readCookie, serializeSessionCookie } from './cookie.js';
import { SESSION_COOKIE } from '../cookies.js';
import { verifiedCredential } from '../credential.js';

export type SessionConfig = AuthConfig['session'];

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  cookie: SESSION_COOKIE,
  idleMinutes: 120,
  absoluteDays: 30,
  sameSite: 'Lax',
};

/** The header the client echoes the CSRF token in (double submit). */
export const CSRF_HEADER = 'X-CSRF-Token';
/** `last_seen_at` is refreshed at most this often. */
export const TOUCH_INTERVAL_MS = 60_000;

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const CSRF_SHAPE = /^[A-Za-z0-9_-]{43}$/;
const CSRF_LABEL = new TextEncoder().encode('solobrand.csrf.v1');
const MAX_USER_AGENT = 512;

/**
 * The session's CSRF API. `token(ctx)` is the shape of @solobrand/http's
 * `CsrfTokenSource`, so `csrf({ tokens: sessions })` works as is.
 */
export interface SessionCsrf {
  /** The token bound to this request's session, or null without one. */
  token(ctx: HttpContext): Promise<string | null>;
  csrfToken(ctx: HttpContext): Promise<string>;
  verifyCsrf(ctx: HttpContext, token?: string | null): Promise<boolean>;
}

export const SQL = {
  /** The session and, beside it, the account's CURRENT credential version (null when the account is gone). */
  find:
    'SELECT s.id_hash, s.user_id, s.csrf_hash, s.last_seen_at, s.expires_at, s.auth_version, u.auth_version AS user_auth_version FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id_hash = ? LIMIT 1',
  /** The version is the one the login verified, or — without one — the account's current one. */
  insert:
    'INSERT INTO sessions (id_hash, user_id, csrf_hash, last_seen_at, expires_at, ip, user_agent, created_at, auth_version) SELECT ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, auth_version) FROM users WHERE id = ?',
  deleteOne: 'DELETE FROM sessions WHERE id_hash = ?',
  deleteUser: 'DELETE FROM sessions WHERE user_id = ?',
  touch: 'UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?',
  prune: 'DELETE FROM sessions WHERE expires_at <= ? OR last_seen_at <= ?',
  user: 'SELECT id, email, email_verified_at FROM users WHERE id = ? LIMIT 1',
} as const;

export interface SessionRow {
  readonly [key: string]: unknown;
  readonly id_hash: string;
  readonly user_id: number;
  readonly csrf_hash: string;
  readonly last_seen_at: string;
  readonly expires_at: string;
  /** The credential version the login verified. */
  readonly auth_version?: number | null;
  /** The account's current version, read with the row (never stored on it). */
  readonly user_auth_version?: number | null;
}

interface UserRow {
  readonly [key: string]: unknown;
  readonly id: number;
  readonly email: string;
  readonly email_verified_at: string | null;
}

export type UserLoader = (userId: number) => Promise<Pick<User, 'id' | 'email' | 'email_verified_at'> | null>;

export interface SessionManagerOptions {
  readonly db: Database;
  readonly config?: Partial<SessionConfig>;
  readonly clock?: { now(): Date };
  /** How the session's user is loaded; defaults to the `users` table. */
  readonly loadUser?: UserLoader;
}

interface ResolvedSession {
  readonly token: string;
  readonly row: SessionRow;
  readonly principal: Principal;
}

const STATE = Symbol.for('solobrand.auth.session.state');
const PENDING_COOKIES = Symbol.for('solobrand.auth.session.cookies');
const PENDING_CSRF = Symbol.for('solobrand.auth.session.csrf');

function toPrincipal(user: Pick<User, 'id' | 'email' | 'email_verified_at'>): Principal {
  return { id: user.id, email: user.email, emailVerifiedAt: user.email_verified_at, via: 'session', scopes: '*' };
}

async function deriveCsrf(sessionToken: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(sessionToken), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64UrlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', key, CSRF_LABEL)));
}

/** Set-Cookie lines queued on this request by login/logout. */
export function pendingSessionCookies(ctx: HttpContext): readonly string[] {
  const v = ctx.locals.get(PENDING_COOKIES);
  return Array.isArray(v) ? (v as string[]) : [];
}

/**
 * Empties what login/logout queued on this request (Set-Cookie lines and the
 * login's CSRF header). Call it after `applySessionCookies` so a second pass
 * (stacked middleware) writes nothing twice.
 */
export function clearPendingSessionCookies(ctx: HttpContext): void {
  ctx.locals.delete(PENDING_COOKIES);
  ctx.locals.delete(PENDING_CSRF);
}

/**
 * Copies the queued Set-Cookie lines onto a response (a new one if its headers
 * are immutable). After a login it also sends the new session's CSRF token in
 * the `X-CSRF-Token` response header, for the SPA to echo back.
 */
export function applySessionCookies(ctx: HttpContext, response: Response): Response {
  const cookies = pendingSessionCookies(ctx);
  if (cookies.length === 0) return response;
  const out = new Response(response.body, response);
  for (const c of cookies) out.headers.append('Set-Cookie', c);
  const csrf = ctx.locals.get(PENDING_CSRF);
  if (typeof csrf === 'string') out.headers.set(CSRF_HEADER, csrf);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}

/** Middleware: runs the route, then writes the session cookies login/logout queued. */
export const sessionCookies: Middleware = async (ctx, next) => applySessionCookies(ctx, await next());

export class DatabaseSessionManager implements SessionManager, SessionCsrf {
  readonly config: SessionConfig;
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly loadUser: UserLoader;

  constructor(options: SessionManagerOptions) {
    this.db = options.db;
    this.config = { ...DEFAULT_SESSION_CONFIG, ...options.config };
    assertCookieName(this.config.cookie);
    if (!(this.config.idleMinutes > 0) || !(this.config.absoluteDays > 0)) {
      throw new RangeError('auth.session: idleMinutes and absoluteDays must be positive');
    }
    if (this.config.sameSite !== 'Lax' && this.config.sameSite !== 'Strict') {
      throw new RangeError('auth.session.sameSite must be Lax or Strict');
    }
    const clock = options.clock;
    this.now = clock ? () => clock.now() : () => new Date();
    this.loadUser = options.loadUser ?? ((id) => this.db.first<UserRow>(SQL.user, [id]));
  }

  async login(ctx: HttpContext, user: User): Promise<void> {
    const incoming = this.incomingToken(ctx);
    const token = randomToken();
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.config.absoluteDays * 86_400_000);
    const idHash = await sha256Hex(token);
    const csrfHash = await sha256Hex(await deriveCsrf(token));
    const userAgent = ctx.request.headers.get('User-Agent');
    const params: Primitive[] = [
      idHash,
      user.id,
      csrfHash,
      now.toISOString(),
      expiresAt.toISOString(),
      ctx.ip,
      userAgent === null ? null : userAgent.slice(0, MAX_USER_AGENT),
      now.toISOString(),
      verifiedCredential(user)?.version ?? null,
      user.id,
    ];
    const statements: { sql: string; params: readonly Primitive[] }[] = [];
    // Rotation: the id that came in (planted, stolen or just old) dies here.
    if (incoming) statements.push({ sql: SQL.deleteOne, params: [await sha256Hex(incoming)] });
    statements.push({ sql: SQL.insert, params });
    await this.db.batch(statements);

    const row: SessionRow = { id_hash: idHash, user_id: user.id, csrf_hash: csrfHash, last_seen_at: now.toISOString(), expires_at: expiresAt.toISOString() };
    const principal = toPrincipal(user);
    ctx.locals.set(STATE, { token, row, principal } satisfies ResolvedSession);
    ctx.user = principal;
    ctx.locals.set(PENDING_CSRF, await deriveCsrf(token));
    this.queueCookie(ctx, serializeSessionCookie(this.cookieOptions(), token, (expiresAt.getTime() - now.getTime()) / 1000));
  }

  async logout(ctx: HttpContext): Promise<void> {
    const incoming = this.incomingToken(ctx);
    if (incoming) await this.db.execute(SQL.deleteOne, [await sha256Hex(incoming)]);
    ctx.locals.set(STATE, null);
    ctx.locals.delete(PENDING_CSRF);
    if (ctx.user?.via === 'session') ctx.user = null;
    this.queueCookie(ctx, serializeSessionCookie(this.cookieOptions(), '', 0));
  }

  async logoutEverywhere(userId: number): Promise<number> {
    const { changes } = await this.db.execute(SQL.deleteUser, [userId]);
    return changes;
  }

  /** The session behind this request (validated, touched), or null. Cached per request. */
  async current(ctx: HttpContext): Promise<ResolvedSession | null> {
    if (ctx.locals.has(STATE)) return (ctx.locals.get(STATE) as ResolvedSession | null) ?? null;
    const resolved = await this.resolve(ctx);
    ctx.locals.set(STATE, resolved);
    // A cookie that names no live session is told to go away.
    if (!resolved && ctx.request.headers.get('Cookie')?.includes(`${this.config.cookie}=`)) {
      this.queueCookie(ctx, serializeSessionCookie(this.cookieOptions(), '', 0));
    }
    return resolved;
  }

  /** The principal behind the session cookie, or null. Never throws for a bad cookie. */
  async user(ctx: HttpContext): Promise<Principal | null> {
    return (await this.current(ctx))?.principal ?? null;
  }

  async token(ctx: HttpContext): Promise<string | null> {
    const session = await this.current(ctx);
    return session ? deriveCsrf(session.token) : null;
  }

  async csrfToken(ctx: HttpContext): Promise<string> {
    const session = await this.current(ctx);
    if (!session) throw new AppError('unauthenticated');
    return deriveCsrf(session.token);
  }

  /** Checks the token (or the X-CSRF-Token header) against this session's csrf_hash, in constant time. */
  async verifyCsrf(ctx: HttpContext, token?: string | null): Promise<boolean> {
    const submitted = token ?? ctx.request.headers.get(CSRF_HEADER);
    if (typeof submitted !== 'string' || !CSRF_SHAPE.test(submitted)) return false;
    const session = await this.current(ctx);
    if (!session) return false;
    return timingSafeEqual(await sha256Hex(submitted), session.row.csrf_hash);
  }

  /** Deletes every idle or absolutely expired session. Returns how many. */
  async pruneExpired(): Promise<number> {
    const now = this.now();
    const idleCutoff = new Date(now.getTime() - this.config.idleMinutes * 60_000);
    const { changes } = await this.db.execute(SQL.prune, [now.toISOString(), idleCutoff.toISOString()]);
    return changes;
  }

  private async resolve(ctx: HttpContext): Promise<ResolvedSession | null> {
    const token = this.incomingToken(ctx);
    if (!token) return null;
    const idHash = await sha256Hex(token);
    const row = await this.db.first<SessionRow>(SQL.find, [idHash]);
    // Belt and braces: the row must be the one we asked for.
    if (!row || typeof row.id_hash !== 'string' || !timingSafeEqual(row.id_hash, idHash)) return null;

    // AUD-23: minted for a credential that is no longer the account's (or the account is gone).
    if (row.user_auth_version === null || row.user_auth_version === undefined || Number(row.auth_version ?? 0) !== Number(row.user_auth_version)) {
      await this.db.execute(SQL.deleteOne, [idHash]);
      return null;
    }

    const now = this.now().getTime();
    const expiresAt = Date.parse(row.expires_at);
    const lastSeen = Date.parse(row.last_seen_at);
    const idleLimit = this.config.idleMinutes * 60_000;
    if (!Number.isFinite(expiresAt) || !Number.isFinite(lastSeen) || now >= expiresAt || now - lastSeen >= idleLimit) {
      await this.db.execute(SQL.deleteOne, [idHash]);
      return null;
    }

    const user = await this.loadUser(Number(row.user_id));
    if (!user) {
      await this.db.execute(SQL.deleteOne, [idHash]);
      return null;
    }

    let current = row;
    if (now - lastSeen >= TOUCH_INTERVAL_MS) {
      const seen = new Date(now).toISOString();
      await this.db.execute(SQL.touch, [seen, idHash]);
      current = { ...row, last_seen_at: seen };
    }
    return { token, row: current, principal: toPrincipal(user) };
  }

  private incomingToken(ctx: HttpContext): string | null {
    const value = readCookie(ctx.request.headers.get('Cookie'), this.config.cookie);
    return value !== null && TOKEN_SHAPE.test(value) ? value : null;
  }

  private cookieOptions(): { name: string; sameSite: 'Lax' | 'Strict' } {
    return { name: this.config.cookie, sameSite: this.config.sameSite };
  }

  private queueCookie(ctx: HttpContext, line: string): void {
    // One session cookie per response: the last login/logout wins.
    const others = pendingSessionCookies(ctx).filter((c) => !c.startsWith(`${this.config.cookie}=`));
    ctx.locals.set(PENDING_COOKIES, [...others, line]);
  }
}

export function createSessionManager(options: SessionManagerOptions): DatabaseSessionManager {
  return new DatabaseSessionManager(options);
}
