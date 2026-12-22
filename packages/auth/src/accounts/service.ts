import { AppError, ok, err, type AppErrorShape, type Clock, type EventBus, type Logger, type Result, type Translator } from '@solobrand/core';
import type { Database, Primitive } from '@solobrand/db';
import { formatMessageKey } from '@solobrand/validation';
import { isLocalOrigin } from '@solobrand/http';
import type { AccountService, AuthConfig, Mailer, PasswordHasher, User } from '../contracts.js';
import { Throttle } from '../throttle/index.js';
import { isEmail, normalizeEmail } from './email.js';
import { renderAccountMail, type AccountMailKind } from './mail.js';
import { passwordProblems } from './policy.js';
import { randomToken, sha256Hex } from '../crypto/index.js';
import { rememberCredential, verifiedCredential } from '../credential.js';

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
  passwordResetLink: 'auth.password_reset_link',
} as const;

interface UserRow {
  readonly id: number;
  readonly email: string;
  readonly name: string | null;
  readonly password_hash: string;
  readonly email_verified_at: string | null;
  readonly created_at: string;
  readonly auth_version?: number | null;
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

/** The trust row of a device: bound to the account AND the password hash that was verified. */
function deviceTrustKey(row: { email: string; password_hash: string }, device: string): Promise<string> {
  return Throttle.key('device', normalizeEmail(row.email), row.password_hash, device);
}

/** Looked up when the request carries no usable device token, so every login does the same lookup (AUD-30). */
const NO_DEVICE = '-'.repeat(43);

/** How many register / forgot / reset / resend requests one source may make per window (AUD-24): maxAttempts × this. */
export const FLOW_BUDGET_FACTOR = 4;

/** The per-source request flows that are rate limited before any hashing or mailing (AUD-24). */
/**
 * The frontend pages the account e-mails link to (the template's `web/src/App.tsx`). They are
 * SPA routes served from the static assets, never Worker routes: a GET on `/auth/login` reaches
 * the Worker (`run_worker_first` sends `/auth/*` there) and answers 404. `/auth/reset-password`
 * and `/auth/verify-email` are the two `run_worker_first` exclusions; no API route may share them.
 */
export const AUTH_PAGES = {
  login: '/login',
  forgotPassword: '/forgot-password',
  resetPassword: '/auth/reset-password',
  verifyEmail: '/auth/verify-email',
} as const;

export type AccountFlow = 'register' | 'forgot-password' | 'reset-password' | 'verification-resend';

const USER_COLUMNS = 'id, email, name, password_hash, email_verified_at, created_at, auth_version';

const versionOf = (row: UserRow): number => Number(row.auth_version ?? 0);

/**
 * AUD-24: counts one request of `flow` from `ip` (its /64 for IPv6) and refuses
 * past `maxAttempts × FLOW_BUDGET_FACTOR` per window. Hit-first (one atomic
 * upsert that returns the count), so concurrent requests cannot slip past it.
 * The routes call it BEFORE any hashing or mailing. No address = one shared bucket.
 */
export async function limitAccountFlow(
  deps: { readonly db: Database; readonly clock: Clock; readonly config: AuthConfig },
  flow: AccountFlow,
  ip: string | null,
): Promise<Result<void>> {
  const throttle = new Throttle(deps.db, deps.clock, deps.config.throttle);
  const key = await Throttle.key('flow-ip', flow, ip === null ? null : ipBucket(ip));
  if ((await throttle.hit(key)) <= deps.config.throttle.maxAttempts * FLOW_BUDGET_FACTOR) return ok(undefined);
  const seconds = await throttle.availableIn(key);
  return failure('rate_limited', 'auth.throttled', { params: { seconds, retryAfter: seconds } });
}

/**
 * Whether links built on `appUrl` open for whoever was served at `origin` (the
 * request's URL). A local `appUrl` (the template's `http://localhost:8787`
 * fallback when APP_URL never reached the deploy) is only good for a local
 * request: from a deployed app it would mail a link nobody can open. No origin
 * (a job, a test) trusts `appUrl`. The request's own host is never used to build
 * the link instead: that would let a forged Host header choose where a reset
 * token goes (reset-link poisoning).
 */
export function appUrlServes(appUrl: string, origin: string | null | undefined): boolean {
  if (origin === null || origin === undefined || origin === '') return true;
  return !isLocalOrigin(appUrl) || isLocalOrigin(origin);
}

/** The error of `appUrlServes(…) === false`: 503, the app is misconfigured (APP_URL), not the caller. */
export function appUrlMissing(): AppError {
  return new AppError('unavailable', 'auth.app_url_missing');
}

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
 * (one hash verification either way), runs the device lookup either way and
 * counts the failure the same; `requestPasswordReset` and `sendVerification`
 * return nothing; `register` hashes in both branches, does the same database
 * work before answering, and mails the existing owner instead of the new one;
 * the HTTP layer answers both identically and mails after the response (see
 * provider/requests.ts).
 */
export class DatabaseAccountService implements AccountService {
  private dummyHash: Promise<string> | null = null;
  private readonly throttle: Throttle;

  constructor(private readonly deps: AccountServiceDeps) {
    this.throttle = new Throttle(deps.db, deps.clock, deps.config.throttle);
  }

  // ── register ─────────────────────────────────────────────────────────

  register(input: { email: string; password: string; name?: string }): Promise<Result<User>> {
    return this.registerWith(input, (work) => work());
  }

  /**
   * `register`, with the mail (and the event) handed to `defer` instead of
   * awaited — the route passes `waitUntil` (AUD-30). Before the answer both
   * branches do the same work: one hash, the lookup by e-mail and one write
   * that returns a row (the new user, or the owner's mail-budget counter).
   */
  registerDeferred(input: { email: string; password: string; name?: string }, defer: (work: () => Promise<void>) => void): Promise<Result<User>> {
    return this.registerWith(input, async (work) => defer(work));
  }

  private async registerWith(
    input: { email: string; password: string; name?: string },
    run: (work: () => Promise<void>) => Promise<void>,
  ): Promise<Result<User>> {
    const email = normalizeEmail(String(input.email ?? ''));
    if (!isEmail(email)) return fieldError('email', ['auth.email_invalid']);
    const problems = passwordProblems(input.password, this.deps.config, email);
    if (problems.length > 0) return fieldError('password', problems.map((p) => formatMessageKey(p.key, p.params)));
    const name = typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim().slice(0, 255) : null;

    // Hash first, in both branches: the cost is the same whether or not the address exists.
    const hash = await this.deps.hasher.hash(input.password);
    const existing = await this.findByEmail(email);
    if (existing) {
      // Mail-bomb guard, hit-first (AUD-25): the owner hears about it at most once per window.
      const send = (await this.throttle.hit(await Throttle.key('exists-mail', Number(existing.id)))) <= 1;
      await run(async () => {
        if (send) await this.mail(existing.email, 'exists', { url: this.link(AUTH_PAGES.login, null) });
      });
      return failure('conflict', 'auth.email_taken');
    }

    const now = this.nowIso();
    let row: UserRow | null;
    try {
      row = await this.deps.db.first<UserRow>(
        `INSERT INTO users (email, name, password_hash, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?) RETURNING ${USER_COLUMNS}`,
        [email, name, hash, now, now],
      );
    } catch (e) {
      // A concurrent register won the unique index: same answer as above.
      const raced = await this.findByEmail(email);
      if (raced) return failure('conflict', 'auth.email_taken');
      throw e;
    }
    if (!row) throw new AppError('internal', 'errors.internal');
    const user = toUser(row);
    await run(async () => {
      await this.emit(accountEvents.registered, { userId: user.id });
      await this.sendVerification(user.id);
    });
    return ok(user);
  }

  // ── login ────────────────────────────────────────────────────────────

  attempt(email: string, password: string, ip: string | null): Promise<Result<User>> {
    return this.attemptFrom(email, password, ip, null);
  }

  /**
   * `attempt` plus the browser's known-device token (OWASP device cookies, SEC-011).
   *
   * Device trust is resolved FIRST (AUD-26), and the lookup runs on every
   * request, with a placeholder token when there is none, so a known e-mail and
   * an unknown one cost the same (AUD-30). A device that logged in to this
   * account before spends only its own budget (maxAttempts): neither the
   * e-mail+source pair, nor the source, nor the account counter — so nobody on
   * the owner's NAT and nobody spraying the account locks out the owner's
   * browser. Any other request hits three counters atomically BEFORE the password
   * is verified (SEC-006): e-mail+source, source (10x) and the account (10x), so
   * rotating addresses buys nothing (SEC-007). Unknown e-mails count the same.
   *
   * The returned `User` remembers the credential it verified (`credential.ts`):
   * the session and the device trust are bound to it, never to a re-read (AUD-23).
   */
  async attemptFrom(email: string, password: string, ip: string | null, device: string | null): Promise<Result<User>> {
    const normalized = normalizeEmail(String(email ?? ''));
    const { maxAttempts, decaySeconds } = this.deps.config.throttle;
    const source = ip === null ? null : ipBucket(ip);
    const wide = maxAttempts * 10;

    const row = normalized === '' ? null : await this.findByEmail(normalized);
    const presented = looksLikeSecret(device) ? device : null;
    const trustKey = await deviceTrustKey(row ?? { email: normalized, password_hash: '' }, presented ?? NO_DEVICE);
    const trusted = (await this.throttle.live(trustKey)) && row !== null && presented !== null;

    let lockKey: string;
    let onSuccess: () => Promise<void>;
    if (trusted) {
      const deviceKey = await Throttle.key('login-device', trustKey);
      if ((await this.throttle.hit(deviceKey)) > maxAttempts) return this.lockedOut(deviceKey);
      lockKey = deviceKey;
      onSuccess = () => this.throttle.clear(deviceKey);
    } else {
      // Each key is derived just before its counter: a locked request stops at the first one.
      const pairKey = await Throttle.key('login', normalized, source);
      if ((await this.throttle.hit(pairKey)) > maxAttempts) return this.lockedOut(pairKey);
      const ipKey = source === null ? null : await Throttle.key('login-ip', source);
      if (ipKey !== null && (await this.throttle.hit(ipKey)) > wide) return this.lockedOut(ipKey);
      const accountKey = await Throttle.key('login-account', normalized);
      if ((await this.throttle.hit(accountKey)) > wide) return this.lockedOut(accountKey);
      lockKey = pairKey;
      onSuccess = async () => {
        // A success only spends budget it already proved it deserved.
        await this.throttle.clear(pairKey);
        await this.throttle.clear(accountKey);
        if (ipKey !== null) await this.throttle.release(ipKey);
      };
    }

    const dummy = await this.dummy(); // resolved for every caller, so the first one is not an outlier
    const plain = typeof password === 'string' ? password : '';
    const valid = await this.deps.hasher.verify(plain, row ? row.password_hash : dummy);

    if (!row || !valid || plain === '') {
      await this.emit(accountEvents.failed, { userId: row ? Number(row.id) : null });
      if ((await this.throttle.attempts(lockKey)) >= maxAttempts) await this.emit(accountEvents.lockout, { seconds: decaySeconds });
      return fieldError('email', ['auth.failed']);
    }

    await onSuccess();
    const version = versionOf(row);
    let hash = row.password_hash;
    if (this.deps.hasher.needsRehash(row.password_hash)) {
      const rehashed = await this.deps.hasher.hash(plain);
      // Only over the credential that was verified: a reset that landed meanwhile is never overwritten.
      const { changes } = await this.deps.db.execute(
        'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND password_hash = ? AND auth_version = ?',
        [rehashed, this.nowIso(), row.id, row.password_hash, version],
      );
      if (changes !== 1) return fieldError('email', ['auth.failed']);
      hash = rehashed;
    }
    const user = rememberCredential(toUser(row), { hash, version });
    await this.emit(accountEvents.login, { userId: user.id });
    return ok(user);
  }

  /**
   * Issues a fresh known-device token after a successful login (rotating the
   * previous one). Only its digest is stored, bound to the password hash: a
   * reset or password change untrusts every device at once.
   *
   * Pass the `User` that `attemptFrom` returned: the trust is then bound to the
   * hash that login VERIFIED (AUD-23), so a login that checked the old password
   * while a reset landed trusts nothing usable. A bare id (or any other `User`)
   * binds to the hash read now — only for a credential you checked yourself.
   */
  async trustDevice(user: number | User, previous: string | null = null): Promise<string> {
    const credential = typeof user === 'number' ? null : verifiedCredential(user);
    let bound: { email: string; password_hash: string };
    if (credential !== null && typeof user !== 'number') bound = { email: user.email, password_hash: credential.hash };
    else {
      const row = await this.findById(typeof user === 'number' ? user : user.id);
      if (!row) throw new AppError('not_found', 'auth.user_not_found');
      bound = row;
    }
    if (looksLikeSecret(previous)) await this.throttle.clear(await deviceTrustKey(bound, previous));
    const plain = randomToken();
    const expires = new Date(this.deps.clock.now().getTime() + DEVICE_TTL_DAYS * 86_400_000).toISOString();
    await this.deps.db.execute(
      'INSERT INTO auth_attempts (key, attempts, reset_at) VALUES (?, 0, ?) ON CONFLICT(key) DO UPDATE SET attempts = 0, reset_at = excluded.reset_at',
      [await deviceTrustKey(bound, plain), expires],
    );
    return plain;
  }

  /**
   * Counts one request of `flow` from `ip` (its /64 for IPv6) and refuses past
   * `maxAttempts × FLOW_BUDGET_FACTOR` per window (AUD-24). The route calls it
   * BEFORE any hashing or mailing; hit-first, so concurrent requests cannot slip
   * past the budget. Requests without an address share one bucket.
   */
  limitFlow(flow: AccountFlow, ip: string | null): Promise<Result<void>> {
    return limitAccountFlow(this.deps, flow, ip);
  }

  // ── verification ─────────────────────────────────────────────────────

  async sendVerification(userId: number): Promise<void> {
    const row = await this.findById(userId);
    if (!row || row.email_verified_at !== null) return;
    // Hit-first (AUD-25): concurrent resends cannot all pass a check made before the count.
    const key = await Throttle.key('verify-mail', userId);
    if ((await this.throttle.hit(key)) > this.deps.config.throttle.maxAttempts) return;

    const minutes = this.deps.config.verification.ttlMinutes;
    const plain = await this.issueToken('email_verifications', Number(row.id), minutes);
    await this.mail(row.email, 'verify', { url: this.link(AUTH_PAGES.verifyEmail, plain), minutes });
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

  /**
   * `origin`: the URL of the request being served, when there is one. With a
   * local `appUrl` and a non-local origin no link is minted (it would not open):
   * logged as `auth.app_url_missing`; the route answers 503 before getting here.
   */
  async requestPasswordReset(email: string, origin?: string | null): Promise<void> {
    if (!appUrlServes(this.deps.config.appUrl, origin)) {
      this.deps.logger?.error('auth.app_url_missing', { appUrl: this.deps.config.appUrl, flow: 'reset' });
      return;
    }
    const normalized = normalizeEmail(String(email ?? ''));
    if (!isEmail(normalized)) return;
    // Hit-first (AUD-25): N concurrent requests send at most maxAttempts mails.
    const key = await Throttle.key('reset-mail', normalized);
    if ((await this.throttle.hit(key)) > this.deps.config.throttle.maxAttempts) return;

    const row = await this.findByEmail(normalized);
    if (!row) return;
    const minutes = this.deps.config.reset.ttlMinutes;
    const plain = await this.issueToken('password_resets', Number(row.id), minutes);
    await this.mail(row.email, 'reset', { url: this.link(AUTH_PAGES.resetPassword, plain), minutes });
  }

  /**
   * The same one-use link «forgot password» mails (same table, TTL and effect:
   * older links spent, every session closed and API token revoked on use), handed
   * to the caller instead of mailed. For server-to-server flows that deliver it
   * themselves (owner-access@1 `owners.access_link`). Nothing is mailed and the
   * throttle of the mail flow is not touched; the caller authorizes and audits.
   * Errors: `not_found` (no such user), `unavailable` `auth.app_url_missing`
   * (see `appUrlServes`).
   */
  async issuePasswordResetLink(userId: number, options: { origin?: string | null } = {}): Promise<Result<{ link: string; expires_at: string }>> {
    if (!appUrlServes(this.deps.config.appUrl, options.origin)) {
      this.deps.logger?.error('auth.app_url_missing', { appUrl: this.deps.config.appUrl, flow: 'reset-link' });
      return err(appUrlMissing());
    }
    if (!Number.isSafeInteger(userId) || userId <= 0) return failure('not_found', 'auth.user_not_found');
    const row = await this.findById(userId);
    if (!row) return failure('not_found', 'auth.user_not_found');
    const minutes = this.deps.config.reset.ttlMinutes;
    const { plain, expires } = await this.issueTokenWithExpiry('password_resets', Number(row.id), minutes);
    await this.emit(accountEvents.passwordResetLink, { userId: Number(row.id) });
    return ok({ link: this.link(AUTH_PAGES.resetPassword, plain), expires_at: expires });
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
    await this.mail(user.email, 'changed', { url: this.link(AUTH_PAGES.forgotPassword, null) });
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
    // Over the credential that was verified (AUD-23): if a reset landed meanwhile, the
    // password checked above is no longer the current one, and this change loses. Like a
    // reset it closes every session AND revokes every API token (AUD-27, ASVS 3.3.3).
    if (!(await this.replacePassword(user.id, hash, { revokeTokens: true, expectVersion: versionOf(user) }))) {
      return fieldError('current_password', ['auth.password.current_invalid']);
    }
    await this.emit(accountEvents.passwordChanged, { userId });
    await this.mail(user.email, 'changed', { url: this.link(AUTH_PAGES.forgotPassword, null) });
    return ok(undefined);
  }

  // ── internals ────────────────────────────────────────────────────────

  /**
   * One D1 batch (all or nothing): the new hash and `auth_version + 1` (every
   * session minted for the old credential is dead from here on, AUD-23), every
   * outstanding reset link spent, every session closed and every API token
   * revoked. With `expectVersion` the hash is set only over that version, and the
   * rest of the batch runs only where that hash landed. True when it did.
   */
  private async replacePassword(userId: number, hash: string, options: { revokeTokens: boolean; expectVersion?: number }): Promise<boolean> {
    const now = this.nowIso();
    const expected = options.expectVersion;
    const tail = (sql: string, params: Primitive[]): { sql: string; params: Primitive[] } =>
      expected === undefined ? { sql, params } : { sql: `${sql} AND (SELECT password_hash FROM users WHERE id = ?) = ?`, params: [...params, userId, hash] };
    const statements: { sql: string; params: Primitive[] }[] = [
      expected === undefined
        ? { sql: 'UPDATE users SET password_hash = ?, auth_version = auth_version + 1, updated_at = ? WHERE id = ?', params: [hash, now, userId] }
        : {
            sql: 'UPDATE users SET password_hash = ?, auth_version = auth_version + 1, updated_at = ? WHERE id = ? AND auth_version = ?',
            params: [hash, now, userId, expected],
          },
      tail('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [now, userId]),
      tail('DELETE FROM sessions WHERE user_id = ?', [userId]),
    ];
    if (options.revokeTokens) {
      statements.push(tail('UPDATE api_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now, userId]));
    }
    await this.deps.db.batch(statements);
    if (expected === undefined) return true;
    const row = await this.deps.db.first<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = ?', [userId]);
    return row !== null && row.password_hash === hash;
  }

  private async issueToken(table: 'email_verifications' | 'password_resets', userId: number, ttlMinutes: number): Promise<string> {
    return (await this.issueTokenWithExpiry(table, userId, ttlMinutes)).plain;
  }

  private async issueTokenWithExpiry(table: 'email_verifications' | 'password_resets', userId: number, ttlMinutes: number): Promise<{ plain: string; expires: string }> {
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
    return { plain, expires };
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

  private dummy(): Promise<string> {
    this.dummyHash ??= this.deps.hasher.hash(randomToken());
    return this.dummyHash;
  }

  private async mail(to: string, kind: AccountMailKind, params: { url: string; minutes?: number }): Promise<void> {
    const message = renderAccountMail(this.deps.i18n, kind, params);
    // P26-22-F2 (SB·6): only what the person asks for to get in counts as access. 'exists' can be set off by
    // anyone toward any address, and 'changed' is a notice: both go on the app's normal count, so a stranger
    // can never use up the access count that protects verify and reset.
    const access = kind === 'verify' || kind === 'reset';
    try {
      const sent = await this.deps.mailer.send({ to, ...message, ...(access ? { purpose: 'access' as const } : {}) });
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
