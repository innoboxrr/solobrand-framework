import { describe, expect, it } from 'vitest';
import * as kit from './index.js';

describe('@solobrand/react public API', () => {
  it('exports the F6 client and auth pieces named in the contract', () => {
    for (const name of [
      'createApiClient',
      'AuthProvider',
      'useAuth',
      'RequireAuth',
      'GuestOnly',
      'LoginPage',
      'RegisterPage',
      'ForgotPasswordPage',
      'ResetPasswordPage',
      'VerifyEmailPage',
      'useT',
      'I18nProvider',
      'ApiClientError',
      'isApiError',
    ]) {
      expect(typeof (kit as Record<string, unknown>)[name], name).toBe('function');
    }
    expect(kit.CSRF_HEADER).toBe('X-CSRF-Token');
    expect(kit.LOCALES).toEqual(['es', 'en']);
  });
});
