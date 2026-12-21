import { AppError } from '@solobrand/core';
import type { Router } from '@solobrand/http';
import {
  ChangePasswordRequest,
  CreateTokenRequest,
  CsrfRequest,
  ForgotPasswordRequest,
  ListTokensRequest,
  LoginRequest,
  LogoutAllRequest,
  LogoutRequest,
  MeRequest,
  RegisterRequest,
  ResendVerificationRequest,
  ResetPasswordRequest,
  RevokeTokenRequest,
  SessionStateRequest,
  VerifyEmailRequest,
} from './requests.js';

export interface AuthRoutesOptions {
  /** Path prefix (default `/auth`). */
  readonly prefix?: string;
  /** When true, minting API tokens also needs a verified e-mail. */
  readonly verificationRequired?: boolean;
  /** False: no `/tokens` routes (the app has no API tokens, P24-249). Default true. */
  readonly tokens?: boolean;
}

/**
 * The account routes, named `auth.*`. The auth provider mounts them through
 * the http KernelRegistry; call this yourself only to change the prefix (the
 * provider's mount then skips) or when opting out of the registry.
 */
const mounted = new WeakSet<Router>();

/** True once `authRoutes` ran on this router (the provider then skips its own mount). */
export function authRoutesMounted(router: Router): boolean {
  return mounted.has(router);
}

export function authRoutes(router: Router, options: AuthRoutesOptions = {}): void {
  // Idempotent per router: an app that still mounts /auth by hand and the
  // provider's KernelRegistry contribution never register the routes twice.
  if (mounted.has(router)) return;
  mounted.add(router);
  const tokenMiddleware = options.verificationRequired ? ['auth:session', 'verified'] : ['auth:session'];
  router.group({ prefix: options.prefix ?? '/auth', name: 'auth.', middleware: ['auth.cookies'] }, (r) => {
    r.post('/register', RegisterRequest).name('register').middleware('guest');
    r.post('/login', LoginRequest).name('login').middleware('guest');
    r.post('/logout', LogoutRequest).name('logout').middleware('auth:session');
    r.post('/logout-all', LogoutAllRequest).name('logout-all').middleware('auth:session');
    r.post('/forgot-password', ForgotPasswordRequest).name('forgot-password');
    // Not `/reset-password`: that path is the SPA page the reset e-mail links to (AUTH_PAGES), which
    // `run_worker_first` keeps out of the Worker, so a POST there never reached it once deployed (405).
    // An app that already mounted this path itself (the workaround before 0.1.21) keeps its own.
    try {
      r.post('/password/reset', ResetPasswordRequest).name('reset-password');
    } catch (e) {
      if (!(e instanceof AppError && e.messageKey === 'errors.route_duplicate')) throw e;
    }
    r.post('/password', ChangePasswordRequest).name('password').middleware('auth:session');
    // Session-only, and the session must be the account's own (SB·7.22): the link proves the inbox,
    // not the password. Someone who registered another person's e-mail keeps that account's
    // password; if a click with no session verified it, they would hold a verified account.
    r.post('/email/verify', VerifyEmailRequest).name('verification.verify').middleware('auth:session');
    // Session-only, like logout-all (P24-72, AUD-28): a token cannot make the account mail itself.
    r.post('/email/resend', ResendVerificationRequest).name('verification.resend').middleware('auth:session');
    r.get('/me', MeRequest).name('me').middleware('auth');
    r.get('/session', SessionStateRequest).name('session');
    r.get('/csrf', CsrfRequest).name('csrf');
    if (options.tokens === false) return;
    r.get('/tokens', ListTokensRequest).name('tokens.index').middleware(...tokenMiddleware);
    r.post('/tokens', CreateTokenRequest).name('tokens.store').middleware(...tokenMiddleware);
    r.delete('/tokens/:id(\\d+)', RevokeTokenRequest).name('tokens.destroy').middleware(...tokenMiddleware);
  });
}
