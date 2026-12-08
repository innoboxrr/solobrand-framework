import type { AuthConfig } from '../contracts.js';
import { checkPassword } from '../passwords/index.js';

export interface PasswordProblemDetail {
  readonly key: string;
  readonly params?: Readonly<Record<string, number>>;
}

/**
 * The app's password policy for a new password (`auth.passwords`): length in
 * code points (`minLength`), a ceiling, the common-password list (only with
 * `rejectCommon: true`) plus "not your e-mail". Every path that sets a
 * password (register, owner setup via the reset link, reset, change) uses it.
 * Returns translation keys (empty = acceptable).
 */
export function passwordProblems(password: unknown, config: Pick<AuthConfig, 'passwords'>, email?: string): PasswordProblemDetail[] {
  if (typeof password !== 'string' || password === '') return [{ key: 'auth.password.required' }];
  const min = config.passwords.minLength;
  const rejectCommon = config.passwords.rejectCommon === true;
  const problems: PasswordProblemDetail[] = checkPassword(password, { minLength: min, rejectCommon }).map((key) =>
    key === 'auth.password.too_short' ? { key, params: { min } } : { key },
  );
  if (email !== undefined && password.trim().toLowerCase() === email.trim().toLowerCase()) problems.push({ key: 'auth.password.same_as_email' });
  return problems;
}
