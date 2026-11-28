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
  VerifyEmailRequest,
} from './requests.js';

export interface AuthRoutesOptions {
  /** Path prefix (default `/auth`). */
  readonly prefix?: string;
  /** When true, minting API tokens also needs a verified e-mail. */
  readonly verificationRequired?: boolean;
}

/**
 * The account routes, named `auth.*`. Call it inside the app's `routes`:
 *
 *   createKernel({ app, routes: (r) => { authRoutes(r); … }, middleware: authMiddlewareMap(config), global: [..., 'auth.cookies', 'auth.csrf'] })
 */
export function authRoutes(router: Router, options: AuthRoutesOptions = {}): void {
  const tokenMiddleware = options.verificationRequired ? ['auth:session', 'verified'] : ['auth:session'];
  router.group({ prefix: options.prefix ?? '/auth', name: 'auth.', middleware: ['auth.cookies'] }, (r) => {
    r.post('/register', RegisterRequest).name('register').middleware('guest');
    r.post('/login', LoginRequest).name('login').middleware('guest');
    r.post('/logout', LogoutRequest).name('logout').middleware('auth:session');
    r.post('/logout-all', LogoutAllRequest).name('logout-all').middleware('auth');
    r.post('/forgot-password', ForgotPasswordRequest).name('forgot-password');
    r.post('/reset-password', ResetPasswordRequest).name('reset-password');
    r.post('/password', ChangePasswordRequest).name('password').middleware('auth:session');
    r.post('/email/verify', VerifyEmailRequest).name('verification.verify');
    r.post('/email/resend', ResendVerificationRequest).name('verification.resend').middleware('auth');
    r.get('/me', MeRequest).name('me').middleware('auth');
    r.get('/csrf', CsrfRequest).name('csrf');
    r.get('/tokens', ListTokensRequest).name('tokens.index').middleware(...tokenMiddleware);
    r.post('/tokens', CreateTokenRequest).name('tokens.store').middleware(...tokenMiddleware);
    r.delete('/tokens/:id(\\d+)', RevokeTokenRequest).name('tokens.destroy').middleware(...tokenMiddleware);
  });
}
