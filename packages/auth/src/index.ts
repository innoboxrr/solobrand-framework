export type * from './contracts.js';
import type { ServiceProvider } from '@solobrand/core';
import type { AuthConfig } from './contracts.js';
import { createAuthProvider, type AuthConfigInput, type AuthProviderOptions } from './provider/index.js';

/**
 * Registers everything in `authTokens`, the named middleware
 * (auth, auth:session, auth:token, verified, scope:*, guest), the account
 * routes under /auth and the auth migrations (P24-58).
 *
 * Sections may be partial: `authProvider({ throttle: { maxAttempts: 3 } })`.
 */
export function authProvider(config?: Partial<AuthConfig> | AuthConfigInput, options?: AuthProviderOptions): ServiceProvider {
  return createAuthProvider(config ?? {}, {}, options ?? {});
}

// ── provider ───────────────────────────────────────────────────────────
export {
  authTokens,
  authGuards,
  authMiddlewareToken,
  createAuthProvider,
  defaultAuthParts,
  registerAuthMessages,
  resolveAuthConfig,
  DEFAULT_AUTH_CONFIG,
  authMiddleware,
  authMiddlewareMap,
  authMiddlewareTable,
  authGuardMiddleware,
  registerAuthKernel,
  testHookAllowed,
  authRoutesMounted,
  type AuthProviderOptions,
  type AuthKernelOptions,
  authCookies,
  authCsrf,
  resolvePrincipal,
  authRoutes,
  authMigrations,
  requestTranslator,
  RegisterRequest,
  LoginRequest,
  LogoutRequest,
  LogoutAllRequest,
  ForgotPasswordRequest,
  ResetPasswordRequest,
  ChangePasswordRequest,
  VerifyEmailRequest,
  ResendVerificationRequest,
  MeRequest,
  CsrfRequest,
  ListTokensRequest,
  CreateTokenRequest,
  RevokeTokenRequest,
  type AuthParts,
  type AuthConfigInput,
  type AuthRoutesOptions,
} from './provider/index.js';

// ── accounts ───────────────────────────────────────────────────────────
export {
  DatabaseAccountService,
  accountEvents,
  accountMessages,
  accountMigrations,
  createUsersTable,
  createEmailVerificationsTable,
  createPasswordResetsTable,
  createAuthAttemptsTable,
  passwordProblems,
  normalizeEmail,
  isEmail,
  renderAccountMail,
  memoryMailer,
  unconfiguredMailer,
  Throttle,
  type AccountServiceDeps,
  type MemoryMailer,
  type SentMail,
  type AccountMail,
  type AccountMailKind,
  type ThrottleOptions,
} from './accounts/index.js';

// ── crypto, passwords, sessions, tokens (sibling sub-fronts) ───────────
export { randomToken, sha256Hex, timingSafeEqual, base64UrlEncode, base64UrlDecode } from './crypto/index.js';
export { Pbkdf2PasswordHasher, checkPassword, isCommonPassword, passwordMessages, parsePasswordHash, WORKERS_MAX_PBKDF2_ITERATIONS } from './passwords/index.js';
export { DatabaseSessionManager, SessionGuard, createSessionManager, sessionCookies, applySessionCookies, createSessionsTable, CSRF_HEADER } from './sessions/index.js';
export { bearerToken, DbTokenManager, TokenGuard, createTokenManager, createTokenGuard, tokenAuthMiddleware, scopeMiddleware, principalHasScope, createApiTokensTable, tokenMessages } from './tokens/index.js';

// ── the framework's own cookies: one list (P26-22-P6) ─────────────────
export { FRAMEWORK_COOKIES, SESSION_COOKIE, DEVICE_COOKIE, BUYER_COOKIE, BUYER_NEXT_COOKIE } from './cookies.js';

// ── maintenance + credential version (AUD-29, AUD-23) ─────────────────
export { pruneAuth, pruneAuthTables, PRUNE_SQL, type PruneResult } from './prune.js';
export { rememberCredential, verifiedCredential, type VerifiedCredential } from './credential.js';
export {
  beginIdentity,
  completeIdentity,
  IDENTITY_COOKIE,
  IDENTITY_COOKIE_SECONDS,
  type BeginIdentityInput,
  type BegunIdentity,
  type CompletedIdentity,
  type IdentityProvider,
  type IdentityServices,
  type VerifiedIdentity,
} from './identity/index.js';
export { addAuthVersionColumns, limitAccountFlow, appUrlServes, appUrlMissing, FLOW_BUDGET_FACTOR, AUTH_PAGES, type AccountFlow } from './accounts/index.js';

// ── OAuth 2.1 of the app (P26-22-F2) ───────────────────────────────────
export * from './oauth/index.js';
export { signIn } from './provider/requests.js';
export { ipBucket } from './accounts/service.js';

// ── gate + policies (sub-front) ────────────────────────────────────────
export {
  PolicyGate,
  createGate,
  guest,
  ownerPolicy,
  isOwner,
  OWNER_ABILITIES,
  can,
  authorizeWith,
  type BeforeHook,
  type GateFailure,
  type GateOptions,
  type GuestCheck,
  type AuthorizeOptions,
  type OwnerPolicyOptions,
  type CanOptions,
  type SubjectResolver,
} from './gate/index.js';
