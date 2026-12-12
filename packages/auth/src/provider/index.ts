import { AppError, type Application, type Container, type ServiceProvider } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import type { AuthConfig, Gate, Guard, Mailer, PasswordHasher, SessionManager, TokenManager, AccountService } from '../contracts.js';
import { DatabaseAccountService } from '../accounts/service.js';
import { accountMessages } from '../accounts/messages.js';
import { unconfiguredMailer } from '../accounts/mailers.js';
import { Pbkdf2PasswordHasher, passwordMessages } from '../passwords/index.js';
import { DatabaseSessionManager, SessionGuard, createSessionManager } from '../sessions/index.js';
import { createTokenGuard, createTokenManager, tokenMessages } from '../tokens/index.js';
import { createGate } from '../gate/index.js';
import { resolveAuthConfig, type AuthConfigInput } from './config.js';
import { kernelRegistry, readTestPrincipal } from '@solobrand/http';
import type { TestPrincipalReader } from '../sessions/guard.js';
import { authCookies, authCsrf, authGuardMiddleware, authMiddleware, type AuthKernelOptions } from './middleware.js';
import { authRoutes, authRoutesMounted } from './routes.js';
import { authGuards, authMiddlewareToken, authTokens } from './tokens.js';

/** Each piece the provider builds; override one to swap it (tests, a custom store). */
export interface AuthParts {
  hasher(config: AuthConfig, c: Container): PasswordHasher;
  sessions(config: AuthConfig, c: Container, app: Application): SessionManager;
  sessionGuard(config: AuthConfig, c: Container, app: Application): Guard;
  tokens(config: AuthConfig, c: Container, app: Application): TokenManager;
  tokenGuard(config: AuthConfig, c: Container, app: Application): Guard;
  accounts(config: AuthConfig, c: Container, app: Application): AccountService;
  gate(config: AuthConfig, c: Container, app: Application): Gate;
  /** Used only when nothing else bound `authTokens.mailer` (e.g. @solobrand/platform). */
  mailer(config: AuthConfig, c: Container, app: Application): Mailer;
}

/**
 * Whether the `actingAs()` test hook may reach the guards at all (SEC-013): the
 * flag must be exactly '1' AND the key must look random — at least 32 bytes as
 * hex (what `generateTestKey()` makes) or base64url, with no visible repetition.
 * Anything else and the guards are built without the reader: they never consult
 * it, whatever headers a request carries.
 */
export function testHookAllowed(env: Readonly<Record<string, unknown>>): boolean {
  if (env.SOLOBRAND_TESTING !== '1') return false;
  const key = env.SOLOBRAND_TEST_KEY;
  if (typeof key !== 'string') return false;
  const hex = /^[0-9a-f]+$/i.test(key);
  if (hex ? key.length < 64 : !/^[A-Za-z0-9_-]{43,}$/.test(key)) return false;
  const counts = new Map<string, number>();
  for (const ch of key) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  return counts.size >= 10 && Math.max(...counts.values()) <= key.length / 4;
}

/** The hook's reader, re-checked against the request's env on every call. */
const guardedTestReader: TestPrincipalReader = (request, env) => (testHookAllowed(env) ? readTestPrincipal(request, env) : null);

export const defaultAuthParts: AuthParts = {
  hasher: (config) => new Pbkdf2PasswordHasher({ iterations: config.passwords.iterations }),
  sessions: (config, c, app) => createSessionManager({ db: c.make(dbTokens.database), config: config.session, clock: app.clock }),
  sessionGuard: (_config, c, app) => {
    const sessions = c.make(authTokens.sessions);
    if (!(sessions instanceof DatabaseSessionManager)) throw new AppError('internal', 'auth.custom_sessions_need_guard');
    return new SessionGuard(sessions, testHookAllowed(app.env) ? { readTestPrincipal: guardedTestReader } : {});
  },
  tokens: (config, c, app) => createTokenManager({ db: c.make(dbTokens.database), config, clock: app.clock }),
  // `false`, not undefined: the token guard would otherwise read the hook by default.
  tokenGuard: (config, c, app) =>
    createTokenGuard({ db: c.make(dbTokens.database), config, clock: app.clock, readTestPrincipal: testHookAllowed(app.env) ? guardedTestReader : false }),
  accounts: (config, c, app) =>
    new DatabaseAccountService({
      db: c.make(dbTokens.database),
      hasher: c.make(authTokens.hasher),
      mailer: c.make(authTokens.mailer),
      config,
      clock: app.clock,
      i18n: app.i18n,
      logger: app.logger,
      events: app.events,
    }),
  // Deny by default. A policy that throws is denied and reported to the app's log (ids only).
  gate: (_config, _c, app) =>
    createGate({
      report: (f) =>
        app.logger.error('auth.gate_check_failed', {
          ability: f.ability,
          subject: f.subject,
          userId: f.userId,
          error: f.error instanceof Error ? f.error.message : String(f.error),
        }),
    }),
  mailer: (_config, _c, app) => unconfiguredMailer(app.logger),
};

/** The translations every auth piece emits (es, en). */
export function registerAuthMessages(app: Pick<Application, 'i18n'>): void {
  for (const locale of ['es', 'en'] as const) {
    app.i18n.add(locale, passwordMessages[locale]);
    app.i18n.add(locale, tokenMessages[locale]);
    app.i18n.add(locale, accountMessages[locale]);
  }
}

/**
 * The auth provider. `register()` validates the config (defaults ← app
 * config `auth` ← `config`), adds the es/en messages and binds every
 * `authTokens` entry plus the guards and the named middleware, all as lazy
 * singletons. Routes and middleware names are plugged into the kernel with
 * `authRoutes(router)` and `authMiddlewareMap(config)` (the kernel owns its
 * router; see CONTRACT-CHANGES.md).
 */
export interface AuthProviderOptions extends AuthKernelOptions {
  /**
   * Contribute routes, named middleware, the `auth:*` / `scope:*` factories and
   * the globals `auth.cookies` + `auth.csrf` to the http KernelRegistry (default
   * true). `false` = wire them by hand with `authRoutes` / `authMiddlewareTable`.
   */
  readonly kernel?: boolean;
}

/**
 * What the provider hands the kernel: `/auth` (unless the app mounted it),
 * `auth`, `verified`, `guest`, `auth.cookies`, `auth.csrf`, the factories
 * `auth:<session|token>` and `scope:<name>`, and the two globals (after the
 * app's own; an app that lists them keeps its order).
 */
export function registerAuthKernel(app: Application, config: AuthConfig, options: AuthKernelOptions = {}): void {
  const k = kernelRegistry(app);
  k.routes((router) => {
    if (!authRoutesMounted(router)) authRoutes(router, { verificationRequired: config.verification.required, tokens: config.tokens.enabled });
  });
  k.middleware('auth', authMiddleware.auth);
  k.middleware('verified', authMiddleware.verified);
  k.middleware('guest', authMiddleware.guest);
  k.middleware('auth.cookies', authCookies);
  k.middleware('auth.csrf', authCsrf(options));
  k.middlewareFactory('auth', authGuardMiddleware);
  k.middlewareFactory('scope', (name) => authMiddleware.scope(name));
  k.global('auth.cookies');
  k.global('auth.csrf');
}

export function createAuthProvider(config: AuthConfigInput = {}, parts: Partial<AuthParts> = {}, options: AuthProviderOptions = {}): ServiceProvider {
  const p: AuthParts = { ...defaultAuthParts, ...parts };
  return {
    name: 'auth',
    register(app) {
      const fromApp = app.config.has('auth') ? app.config.get<unknown>('auth') : undefined;
      const resolved = resolveAuthConfig([fromApp, config], app.env);
      registerAuthMessages(app);

      app.instance(authTokens.config, resolved);
      app.singleton(authTokens.hasher, (c) => p.hasher(resolved, c));
      app.singleton(authTokens.sessions, (c) => p.sessions(resolved, c, app));
      app.singleton(authGuards.session, (c) => p.sessionGuard(resolved, c, app));
      app.singleton(authTokens.tokens, (c) => p.tokens(resolved, c, app));
      app.singleton(authGuards.token, (c) => p.tokenGuard(resolved, c, app));
      app.singleton(authTokens.accounts, (c) => p.accounts(resolved, c, app));
      app.singleton(authTokens.gate, (c) => p.gate(resolved, c, app));
      if (!app.has(authTokens.mailer)) app.singleton(authTokens.mailer, (c) => p.mailer(resolved, c, app));
      app.instance(authMiddlewareToken, authMiddleware);
      if (options.kernel !== false) registerAuthKernel(app, resolved, options);
    },
    boot(app) {
      // Fail the boot, not the first login, when the hasher's settings are impossible.
      app.make(authTokens.hasher);
    },
  };
}

export { authTokens, authGuards, authMiddlewareToken } from './tokens.js';
export { resolveAuthConfig, DEFAULT_AUTH_CONFIG, type AuthConfigInput } from './config.js';
export { authMiddleware, authMiddlewareMap, authMiddlewareTable, authGuardMiddleware, authCookies, authCsrf, resolvePrincipal, type AuthKernelOptions } from './middleware.js';
export { authRoutes, authRoutesMounted, type AuthRoutesOptions } from './routes.js';
export { authMigrations } from './migrations.js';
export * from './requests.js';
