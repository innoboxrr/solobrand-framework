import { AppError, ok, err, type AppErrorShape, type Clock, type EventBus, type Logger, type Result, type Translator } from '@solobrand/core';
import type { Database, Primitive } from '@solobrand/db';
import { formatMessageKey } from '@solobrand/validation';
import type { AccountService, AuthConfig, Mailer, PasswordHasher, User } from '../contracts.js';
import { Throttle } from '../throttle/index.js';
import { isEmail, normalizeEmail } from './email.js';
import { renderAccountMail, type AccountMailKind } from './mail.js';
import { passwordProblems } from './policy.js';
import { randomToken, sha256Hex } from '../crypto/index.js';

export interface AccountServiceDeps {
  readonly db: Database;
  readonly hasher: PasswordHasher;
  readonly mailer: Mailer;
  readonly config: AuthConfig;
  readonly clock: Clock;
  readonly i18n: Translator;
  readonly logger?: Logger;
  readonly events?: EventBus;
}

/** Events the account flows emit (payloads carry ids, never secrets). */
export const accountEvents = {
  registered: 'auth.registered',
  login: 'auth.login',
  failed: 'auth.failed',
  lockout: 'auth.lockout',
  verified: 'auth.verified',
  passwordReset: 'auth.password_reset',
  passwordChanged: 'auth.password_changed',
} as const;

interface UserRow {
  readonly id: number;
  readonly email: string;
  readonly name: string | null;
  readonly password_hash: string;
  readonly email_verified_at: string | null;
  readonly created_at: string;
  readonly [k: string]: unknown;
}

interface TokenRow {
  readonly user_id: number;
  readonly expires_at: string;
  readonly used_at: string | null;
  readonly [k: string]: unknown;
}

/**
 * The throttle bucket of an address: IPv4 as is, IPv6 by its /64 (one customer's
 * whole prefix is one source; rotating inside it buys nothing).
 */
export function ipBucket(ip: string): string {
  const v = ip.trim().toLowerCase();
  if (!v.includes(':')) return v;
  const [head = '', tail = ''] = v.split('::', 2) as [string, string?] as [string, string];
  const left = head === '' ? [] : head.split(':');
  const right = v.includes('::') ? (tail === '' ? [] : tail.split(':')) : [];
  const groups = v.includes('::') ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  const prefix = groups.slice(0, 4).map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? g.replace(/^0+(?=.)/, '') : g));
  return `${prefix.join(':')}::/64`;
}

/** How long a browser stays a known device for an account. */
export const DEVICE_TTL_DAYS = 90;

/** The trust row of a device: bound to the account AND its current password hash. */
function deviceTrustKey(row: { email: string; password_hash: string }, device: string): Promise<string> {
  return Throttle.key('device', normalizeEmail(row.email), row.password_hash, device);
}

const USER_COLUMNS = 'id, email, name, password_hash, email_verified_at, created_at';

export function toUser(row: UserRow): User {
  return {
    id: Number(row.id),
    email: String(row.email),
    name: row.name === null || row.name === undefined ? null : String(row.name),
    email_verified_at: row.email_verified_at === null || row.email_verified_at === undefined ? null : String(row.email_verified_at),
    created_at: String(row.created_at),
  };
}

const failure = (code: AppErrorShape['code'], messageKey: string, extra: ConstructorParameters<typeof AppError>[2] = {}): Result<never> =>
  err(new AppError(code, messageKey, extra));

const fieldError = (field: string, keys: readonly string[]): Result<never> =>
  failure('validation_failed', 'errors.validation_failed', { errors: { [field]: keys } });

/** A plain token is base64url of ≥ 32 bytes. Anything else is refused before any lookup. */
const looksLikeSecret = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(value);

const INVALID_TOKEN = (): Result<never> => fieldError('token', ['auth.token_invalid']);

/**
 * The account flows over the `Database` contract (raw, parameterized SQL on
 * the tables the auth migrations create).
 *
 * Anti-enumeration: `attempt` verifies a dummy hash when the e-mail is unknown
 * (one hash verification either way) and counts the failure the same;
 * `requestPasswordReset` and `sendVerification` return nothing; `register`
 * hashes in both branches and mails the existing owner instead of the new one,
 * and the HTTP layer answers both identically (see provider/requests.ts).
 */
export class DatabaseAccountService implements AccountService {
  private dummyHash: Promise<string> | null = null;
  private readonly throttle: Throttle;

  constructor(private readonly deps: AccountServiceDeps) {
    this.throttle = new Throttle(deps.db, deps.clock, deps.config.throttle);
  }

  // ── register ─────────────────────────────────────────────────────────

  async register(input: { email: string; password: string; name?: string }): Promise<Result<User>> {
    const email = normalizeEmail(String(input.email ?? ''));
    if (!isEmail(email)) return fieldError('email', ['auth.email_invalid']);
    const problems = passwordProblems(input.password, this.deps.config, email);
    if (problems.length > 0) return fieldError('password', problems.map((p) => formatMessageKey(p.key, p.params)));
    const name = typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim().slice(0, 255) : null;

    // Hash first, in both branches: the cost is the same whether or not the address exists.
    const hash = await this.deps.hasher.hash(input.password);
    const existing = await this.findByEmail(email);
    if (existing) {
      await this.notifyExisting(existing);
      return failure('conflict', 'auth.email_taken');
    }

    const now = this.nowIso();
    let id: number | null;
    try {
      ({ lastRowId: id } = await this.deps.db.execute(
        'INSERT INTO users (email, name, password_hash, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)',
        [email, name, hash, now, now],
      ));
    } catch (e) {
      // A concurrent register won the unique index: same answer as above.
      const raced = await this.findByEmail(email);
      if (raced) return failure('conflict', 'auth.email_taken');
      throw e;
    }
    const row = id === null ? await this.findByEmail(email) : await this.findById(id);
    if (!row) throw new AppError('internal', 'errors.internal');
    const user = toUser(row);
    await this.emit(accountEvents.registered, { userId: user.id });
    await this.sendVerification(user.id);
    return ok(user);
  }

  // ── login ────────────────────────────────────────────────────────────

  attempt(email: string, password: string, ip: string | null): Promise<Result<User>> {
    return this.attemptFrom(email, password, ip, null);
  }

  /**
   * `attempt` plus the browser's known-device token (OWASP device cookies, SEC-011).
   *
   * Three counters are hit atomically BEFORE the password is verified (SEC-006):
   * e-mail+source, source (10x) and — for an unknown device — the account (10x), so
   * rotating addresses buys nothing (SEC-007). A device that logged in to this
   * account before skips the account-wide counter and has its own budget instead:
   * an attacker who keeps the account "locked" for strangers does not lock out its
   * owner's browser. Unknown e-mails are counted exactly the same.
   */
  async attemptFrom(email: string, password: string, ip: string | null, device: string | null): Promise<Result<User>> {
    const normalized = normalizeEmail(String(email ?? ''));
    const { maxAttempts, decaySeconds } = this.deps.config.throttle;
    const source = ip === null ? null : ipBucket(ip);
    const pairKey = await Throttle.key('login', normalized, source);
    const ipKey = source === null ? null : await Throttle.key('login-ip', source);
    const wide = maxAttempts * 10;

    if ((await this.throttle.hit(pairKey)) > maxAttempts) return this.lockedOut(pairKey);
    if (ipKey !== null && (await this.throttle.hit(ipKey)) > wide) return this.lockedOut(ipKey);

    const row = normalized === '' ? null : await this.findByEmail(normalized);
    const trustKey = row && looksLikeSecret(device) ? await deviceTrustKey(row, device) : null;
    const trusted = trustKey !== null && (await this.throttle.live(trustKey));
    // The account-wide counter for strangers; a known device spends its own budget.
    const budgetKey = trusted ? await Throttle.key('login-device', trustKey) : await Throttle.key('login-account', normalized);
    if ((await this.throttle.hit(budgetKey)) > (trusted ? maxAttempts : wide)) return this.lockedOut(budgetKey);

    const dummy = await this.dummy(); // resolved for every caller, so the first one is not an outlier
    const plain = typeof password === 'string' ? password : '';
    const valid = await this.deps.hasher.verify(plain, row ? row.password_hash : dummy);

    if (!row || !valid || plain === '') {
      await this.emit(accountEvents.failed, { userId: row ? Number(row.id) : null });
      if ((await this.throttle.attempts(pairKey)) >= maxAttempts) await this.emit(accountEvents.lockout, { seconds: decaySeconds });
      return fieldError('email', ['auth.failed']);
    }

    // A success only spends budget it already proved it deserved.
    await this.throttle.clear(pairKey);
    await this.throttle.clear(budgetKey);
    if (!trusted) await this.throttle.clear(await Throttle.key('login-account', normalized));
    if (ipKey !== null) await this.throttle.release(ipKey);
    if (this.deps.hasher.needsRehash(row.password_hash)) {
      const rehashed = await this.deps.hasher.hash(plain);
      await this.deps.db.execute('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [rehashed, this.nowIso(), row.id]);
    }
    const user = toUser(row);
    await this.emit(accountEvents.login, { userId: user.id });
    return ok(user);
  }

  /**
   * Issues a fresh known-device token after a successful login (rotating the
   * previous one). Only its digest is stored, bound to the current password hash:
   * a reset or password change untrusts every device at once.
   */
  async trustDevice(userId: number, previous: string | null = null): Promise<string> {
    const row = await this.findById(userId);
    if (!row) throw new AppError('not_found', 'auth.user_not_found');
    if (looksLikeSecret(previous)) await this.throttle.clear(await deviceTrustKey(row, previous));
    const plain = randomToken();
    const expires = new Date(this.deps.clock.now().getTime() + DEVICE_TTL_DAYS * 86_400_000).toISOString();
    await this.deps.db.execute(
      'INSERT INTO auth_attempts (key, attempts, reset_at) VALUES (?, 0, ?) ON CONFLICT(key) DO UPDATE SET attempts = 0, reset_at = excluded.reset_at',
      [await deviceTrustKey(row, plain), expires],
    );
    return plain;
  }

  // ── verification ─────────────────────────────────────────────────────

  async sendVerification(userId: number): Promise<void> {
    const row = await this.findById(userId);
    if (!row || row.email_verified_at !== null) return;
    const key = await Throttle.key('verify-mail', userId);
    if (await this.throttle.tooManyAttempts(key)) return;
    await this.throttle.hit(key);

    const minutes = this.deps.config.verification.ttlMinutes;
    const plain = await this.issueToken('email_verifications', Number(row.id), minutes);
    await this.mail(row.email, 'verify', { url: this.link('/auth/verify-email', plain), minutes });
  }

  verifyEmail(token: string): Promise<Result<User>> {
    return this.verifyEmailFor(token, null);
  }

  /**
   * Like `verifyEmail`, but when someone is signed in the token must be theirs:
   * a signed-in user cannot spend (or even burn) another user's link.
   */
  async verifyEmailFor(token: string, expectedUserId: number | null): Promise<Result<User>> {
    const row = await this.findToken('email_verifications', token);
    if (!row) return INVALID_TOKEN();
    if (expectedUserId !== null && Number(row.user_id) !== expectedUserId) return INVALID_TOKEN();
    if (!(await this.consumeToken('email_verifications', row.hash))) return INVALID_TOKEN();

    const now = this.nowIso();
    await this.deps.db.execute('UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ? AND email_verified_at IS NULL', [now, now, row.user_id]);
    const user = await this.findById(Number(row.user_id));
    if (!user) return INVALID_TOKEN();
    await this.emit(accountEvents.verified, { userId: Number(user.id) });
    return ok(toUser(user));
  }

  // ── password reset ───────────────────────────────────────────────────

  async requestPasswordReset(email: string): Promise<void> {
    const normalized = normalizeEmail(String(email ?? ''));
    if (!isEmail(normalized)) return;
    const key = await Throttle.key('reset-mail', normalized);
    if (await this.throttle.tooManyAttempts(key)) return;
    await this.throttle.hit(key);

    const row = await this.findByEmail(normalized);
    if (!row) return;
    const minutes = this.deps.config.reset.ttlMinutes;
    const plain = await this.issueToken('password_resets', Number(row.id), minutes);
    await this.mail(row.email, 'reset', { url: this.link('/auth/reset-password', plain), minutes });
  }

  async resetPassword(token: string, newPassword: string): Promise<Result<User>> {
    const row = await this.findToken('password_resets', token);
    if (!row) return INVALID_TOKEN();
    const user = await this.findById(Number(row.user_id));
    if (!user) return INVALID_TOKEN();
    const problems = passwordProblems(newPassword, this.deps.config, user.email);
    if (problems.length > 0) return fieldError('password', problems.map((p) => formatMessageKey(p.key, p.params)));

    const hash = await this.deps.hasher.hash(newPassword);
    // Single use: only the request that flips used_at gets to set the password.
    if (!(await this.consumeToken('password_resets', row.hash))) return INVALID_TOKEN();
    await this.replacePassword(user.id, hash, { revokeTokens: true });
    // The owner proved control of the inbox: an attacker's account-wide lockout ends here.
    await this.throttle.clear(await Throttle.key('login-account', user.email));
    await this.emit(accountEvents.passwordReset, { userId: Number(user.id) });
    await this.mail(user.email, 'changed', { url: this.link('/auth/forgot-password', null) });
    const fresh = await this.findById(Number(user.id));
    return ok(toUser(fresh ?? user));
  }

  async changePassword(userId: number, current: string, next: string): Promise<Result<void>> {
    const user = await this.findById(userId);
    if (!user) return failure('not_found', 'auth.user_not_found');
    const key = await Throttle.key('change-password', userId);
    if ((await this.throttle.hit(key)) > this.deps.config.throttle.maxAttempts) return this.lockedOut(key);

    const valid = typeof current === 'string' && current !== '' && (await this.deps.hasher.verify(current, user.password_hash));
    if (!valid) {
      return fieldError('current_password', ['auth.password.current_invalid']);
    }
    const problems = passwordProblems(next, this.deps.config, user.email);
    if (problems.length > 0) return fieldError('password', problems.map((p) => formatMessageKey(p.key, p.params)));

    await this.throttle.clear(key);
    const hash = await this.deps.hasher.hash(next);
    await this.replacePassword(user.id, hash, { revokeTokens: false });
    await this.emit(accountEvents.passwordChanged, { userId });
    await this.mail(user.email, 'changed', { url: this.link('/auth/forgot-password', null) });
    return ok(undefined);
  }

  // ── internals ────────────────────────────────────────────────────────

  /**
   * One D1 batch (all or nothing): the new hash, every outstanding reset link
   * spent, every session closed and — on a reset — every API token revoked.
   */
  private async replacePassword(userId: number, hash: string, options: { revokeTokens: boolean }): Promise<void> {
    const now = this.nowIso();
    const statements: { sql: string; params: Primitive[] }[] = [
      { sql: 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', params: [hash, now, userId] },
      { sql: 'UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', params: [now, userId] },
      { sql: 'DELETE FROM sessions WHERE user_id = ?', params: [userId] },
    ];
    if (options.revokeTokens) {
      statements.push({ sql: 'UPDATE api_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', params: [now, userId] });
    }
    await this.deps.db.batch(statements);
  }

  private async issueToken(table: 'email_verifications' | 'password_resets', userId: number, ttlMinutes: number): Promise<string> {
    const plain = randomToken();
    const now = this.deps.clock.now();
    const expires = new Date(now.getTime() + ttlMinutes * 60_000).toISOString();
    // Only the newest link works: older ones are spent when a new one is sent.
    await this.deps.db.batch([
      { sql: `UPDATE ${table} SET used_at = ? WHERE user_id = ? AND used_at IS NULL`, params: [now.toISOString(), userId] },
      {
        sql: `INSERT INTO ${table} (token_hash, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)`,
        params: [await sha256Hex(plain), userId, expires, now.toISOString()],
      },
    ]);
    return plain;
  }

  /** A live (unused, unexpired) token row, or null. */
  private async findToken(table: 'email_verifications' | 'password_resets', token: unknown): Promise<(TokenRow & { hash: string }) | null> {
    if (!looksLikeSecret(token)) return null;
    const hash = await sha256Hex(token);
    const row = await this.deps.db.first<TokenRow>(`SELECT user_id, expires_at, used_at FROM ${table} WHERE token_hash = ?`, [hash]);
    if (!row || row.used_at !== null || String(row.expires_at) <= this.nowIso()) return null;
    return { ...row, hash };
  }

  /** Atomic compare-and-set on used_at: true for exactly one caller. */
  private async consumeToken(table: 'email_verifications' | 'password_resets', hash: string): Promise<boolean> {
    const now = this.nowIso();
    const { changes } = await this.deps.db.execute(
      `UPDATE ${table} SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
      [now, hash, now],
    );
    return changes === 1;
  }

  private async lockedOut(key: string): Promise<Result<never>> {
    const seconds = await this.throttle.availableIn(key);
    return failure('rate_limited', 'auth.throttled', { params: { seconds, retryAfter: seconds } });
  }

  private async notifyExisting(row: UserRow): Promise<void> {
    // Mail-bomb guard: the owner hears about it at most once per window per address.
    const key = await Throttle.key('exists-mail', Number(row.id));
    if (await this.throttle.tooManyAttempts(key, 1)) return;
    await this.throttle.hit(key);
    await this.mail(row.email, 'exists', { url: this.link('/auth/login', null) });
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= this.deps.hasher.hash(randomToken());
    return this.dummyHash;
  }

  private async mail(to: string, kind: AccountMailKind, params: { url: string; minutes?: number }): Promise<void> {
    const message = renderAccountMail(this.deps.i18n, kind, params);
    try {
      const sent = await this.deps.mailer.send({ to, ...message });
      if (!sent.ok) this.deps.logger?.warn('auth.mail_failed', { kind, code: sent.error.code });
    } catch (e) {
      this.deps.logger?.error('auth.mail_failed', { kind, error: e instanceof Error ? e.message : String(e) });
    }
  }

  private link(path: string, token: string | null): string {
    const url = new URL(path, this.deps.config.appUrl);
    if (token !== null) url.searchParams.set('token', token);
    return url.toString();
  }

  private findByEmail(email: string): Promise<UserRow | null> {
    return this.deps.db.first<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE email = ?`, [email]);
  }

  private findById(id: number): Promise<UserRow | null> {
    return this.deps.db.first<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`, [id]);
  }

  private nowIso(): string {
    return this.deps.clock.now().toISOString();
  }

  private async emit(event: string, payload: Record<string, unknown>): Promise<void> {
    try {
      await this.deps.events?.emit(event, payload);
    } catch {
      // A listener must never break a login.
    }
  }
}
