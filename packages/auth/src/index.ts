export type * from './contracts.js';
import { notImplemented, token, type ServiceProvider } from '@solobrand/core';
import type { AccountService, AuthConfig, AuthTokens, Gate, Mailer, PasswordHasher, SessionManager, TokenManager } from './contracts.js';

export const authTokens: AuthTokens = {
  config: token<AuthConfig>('auth.config'),
  hasher: token<PasswordHasher>('auth.hasher'),
  sessions: token<SessionManager>('auth.sessions'),
  tokens: token<TokenManager>('auth.tokens'),
  accounts: token<AccountService>('auth.accounts'),
  gate: token<Gate>('auth.gate'),
  mailer: token<Mailer>('auth.mailer'),
};

/**
 * Registers everything in `authTokens`, the named middleware
 * (auth, auth:session, auth:token, verified, scope:*, guest), the account
 * routes under /auth and the auth migrations. Implemented by F3 (P24-58).
 */
export function authProvider(_config?: Partial<AuthConfig>): ServiceProvider {
  return notImplemented('F3 auth');
}
