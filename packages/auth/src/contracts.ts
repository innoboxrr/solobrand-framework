/**
 * @solobrand/auth — public contracts (FROZEN by F0).
 *
 * Security is CONFIGURED, never written by the app. Every secret token
 * (session, API token, verification, reset) is random (≥ 32 bytes from
 * crypto.getRandomValues), shown once, and stored only as its SHA-256 hash.
 */
import type { Result, Token } from '@solobrand/core';
import type { HttpContext, Middleware, Principal } from '@solobrand/http';

export interface AuthConfig {
  readonly session: {
    readonly cookie: string; // default '__Host-sb_session'
    readonly idleMinutes: number; // default 120
    readonly absoluteDays: number; // default 30
    readonly sameSite: 'Lax' | 'Strict';
  };
  readonly tokens: {
    /**
     * Whether the app has API tokens at all (app.json `auth.api_tokens`; default true). False
     * (P24-249): no `/auth/tokens` routes, and the `token` guard accepts no bearer token, even one
     * already in the table.
     */
    readonly enabled: boolean;
    /** Scopes an API token may carry. A token with an undeclared scope is refused at creation. */
    readonly scopes: readonly string[];
    readonly defaultTtlDays: number | null; // null = no expiry (discouraged)
    readonly prefix: string; // 'sb_' → tokens look like sb_<id>_<secret>
  };
  readonly passwords: {
    readonly minLength: number; // default 8, never below 8 (an app raises it in config/auth.ts)
    /** Refuse passwords from the common-password list (`auth.password.too_common`). Default false. */
    readonly rejectCommon?: boolean;
    readonly iterations: number; // PBKDF2-SHA256, default 100_000 (the Cloudflare Workers cap)
  };
  readonly verification: { readonly required: boolean; readonly ttlMinutes: number };
  readonly reset: { readonly ttlMinutes: number }; // default 60, single use
  readonly throttle: { readonly maxAttempts: number; readonly decaySeconds: number };
  /**
   * Who may call `POST /auth/register` (app.json `auth.registration`). `open` (the default when
   * absent): anyone. `invite` and `closed`: the route answers 403 `auth.registration_closed`
   * (invitations are not built yet, so `invite` is closed). Accounts created in code are unaffected.
   */
  readonly registration?: 'open' | 'invite' | 'closed';
  /** Where links in mails point (the app's own origin). */
  readonly appUrl: string;
}

export interface User {
  readonly id: number;
  readonly email: string;
  readonly name: string | null;
  readonly email_verified_at: string | null;
  readonly created_at: string;
}

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  /** Constant-time. */
  verify(plain: string, hashed: string): Promise<boolean>;
  /** True when the stored hash used weaker parameters than the config: re-hash on login. */
  needsRehash(hashed: string): boolean;
}

export interface Guard {
  readonly name: 'session' | 'token';
  /** Resolves the principal from the request, or null. Never throws for a bad credential. */
  authenticate(ctx: HttpContext): Promise<Principal | null>;
}

export interface SessionManager {
  /** Rotates: the old session id is invalidated (no session fixation). */
  login(ctx: HttpContext, user: User): Promise<Response | void>;
  logout(ctx: HttpContext): Promise<void>;
  logoutEverywhere(userId: number): Promise<number>;
  /** The CSRF token bound to this session (double-submit header X-CSRF-Token). */
  csrfToken(ctx: HttpContext): Promise<string>;
}

export interface IssuedToken {
  readonly id: number;
  /** Shown ONCE. Only its hash is stored. */
  readonly plainText: string;
  readonly scopes: readonly string[];
  readonly expiresAt: string | null;
}

export interface TokenManager {
  issue(userId: number, name: string, scopes: readonly string[], ttlDays?: number | null): Promise<Result<IssuedToken>>;
  revoke(userId: number, tokenId: number): Promise<boolean>;
  /** Revokes every live token of a user (call it when a team member is deactivated). Returns how many. */
  revokeAll(userId: number): Promise<number>;
  list(userId: number): Promise<readonly { id: number; name: string; scopes: readonly string[]; lastUsedAt: string | null; expiresAt: string | null }[]>;
}

/**
 * The account flows. Every one answers the same whether or not the e-mail
 * exists (no account enumeration) and is throttled.
 */
export interface AccountService {
  register(input: { email: string; password: string; name?: string }): Promise<Result<User>>;
  attempt(email: string, password: string, ip: string | null): Promise<Result<User>>;
  sendVerification(userId: number): Promise<void>;
  verifyEmail(token: string): Promise<Result<User>>;
  /** `origin`: the served request's URL; a local appUrl seen from a non-local origin mints nothing (it would not open). */
  requestPasswordReset(email: string, origin?: string | null): Promise<void>;
  /**
   * The «forgot password» link (one use, reset TTL, older links spent; on use every
   * session closes), returned instead of mailed. The caller authorizes and delivers it.
   * Errors: not_found, unavailable `auth.app_url_missing`. Optional: a custom service may lack it.
   */
  issuePasswordResetLink?(userId: number, options?: { origin?: string | null }): Promise<Result<{ link: string; expires_at: string }>>;
  /** Consumes the token, sets the password, and logs out every session and token. */
  resetPassword(token: string, newPassword: string): Promise<Result<User>>;
  changePassword(userId: number, current: string, next: string): Promise<Result<void>>;
}

/**
 * Why a message is sent. `access`: the person asked for it to get into their account (verification, reset,
 * a sign-in link, an invitation they were sent); SoloBrand counts it apart from the app's other mail
 * (P26-22-F2), so a full daily quota never locks anyone out. Never on mail a stranger can set off toward
 * any address (an «already registered» notice) nor on notices: leave it out.
 */
export type MailPurpose = 'access';

/** One outgoing message: one recipient. */
export interface MailMessage {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly purpose?: MailPurpose;
}

/** Outgoing mail is a port: @solobrand/platform implements it via SoloBrand's services. */
export interface Mailer {
  send(message: MailMessage): Promise<Result<void>>;
}

// ── Authorization ──────────────────────────────────────────────────────

export type Ability = string;

export type PolicyCheck<S = unknown> = (user: Principal, subject: S) => boolean | Promise<boolean>;

/** A policy is a map of abilities. An ability it does not list is DENIED. */
export type Policy<S = unknown> = Partial<Record<Ability, PolicyCheck<S>>>;

export interface Gate {
  define(ability: Ability, check: PolicyCheck): void;
  policy<S>(subjectName: string, policy: Policy<S>): void;
  allows(user: Principal | null, ability: Ability, subject?: { readonly __subject: string } & object): Promise<boolean>;
  /** Throws AppError('forbidden') — or 'not_found' when `hide` is set, so existence is not leaked. */
  authorize(user: Principal | null, ability: Ability, subject?: object, options?: { hide?: boolean }): Promise<void>;
}

/** Named middleware the auth provider registers. */
export interface AuthMiddleware {
  /** 'auth' — session or token; 401 otherwise. */
  readonly auth: Middleware;
  /** 'auth:session' / 'auth:token'. */
  readonly session: Middleware;
  readonly token: Middleware;
  /** 'verified' — 403 until the e-mail is verified. */
  readonly verified: Middleware;
  /** 'scope:<name>' factory. */
  scope(name: string): Middleware;
  /** 'guest' — only when not logged in. */
  readonly guest: Middleware;
}

export interface AuthTokens {
  readonly config: Token<AuthConfig>;
  readonly hasher: Token<PasswordHasher>;
  readonly sessions: Token<SessionManager>;
  readonly tokens: Token<TokenManager>;
  readonly accounts: Token<AccountService>;
  readonly gate: Token<Gate>;
  readonly mailer: Token<Mailer>;
}

/**
 * Tables the auth migrations create (F3 owns them; the generator never writes them):
 * users, sessions(id_hash, user_id, csrf_hash, last_seen_at, expires_at, ip, user_agent),
 * api_tokens(id, user_id, name, token_hash, scopes json, last_used_at, expires_at, revoked_at),
 * email_verifications(token_hash, user_id, expires_at, used_at),
 * password_resets(token_hash, user_id, expires_at, used_at),
 * auth_attempts(key, attempts, reset_at).
 */
export type AuthTables = 'users' | 'sessions' | 'api_tokens' | 'email_verifications' | 'password_resets' | 'auth_attempts';
