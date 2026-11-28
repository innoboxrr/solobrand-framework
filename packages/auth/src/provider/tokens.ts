import { token, type Token } from '@solobrand/core';
import type { AccountService, AuthConfig, AuthMiddleware, AuthTokens, Gate, Guard, Mailer, PasswordHasher, SessionManager, TokenManager } from '../contracts.js';

export const authTokens: AuthTokens = {
  config: token<AuthConfig>('auth.config'),
  hasher: token<PasswordHasher>('auth.hasher'),
  sessions: token<SessionManager>('auth.sessions'),
  tokens: token<TokenManager>('auth.tokens'),
  accounts: token<AccountService>('auth.accounts'),
  gate: token<Gate>('auth.gate'),
  mailer: token<Mailer>('auth.mailer'),
};

/** Container keys the provider adds beside `authTokens`. */
export const authGuards: { readonly session: Token<Guard>; readonly token: Token<Guard> } = {
  session: token<Guard>('auth.guard.session'),
  token: token<Guard>('auth.guard.token'),
};

export const authMiddlewareToken: Token<AuthMiddleware> = token<AuthMiddleware>('auth.middleware');
