import type { AuthConfig } from '../contracts.js';
import { checkPassword } from '../passwords/index.js';

export interface PasswordProblemDetail {
  readonly key: string;
  readonly params?: Readonly<Record<string, number>>;
}

/**
 * The password policy for a new password: the hasher's (length in code
 * points, a ceiling, the common-password list) plus "not your e-mail".
 * Returns translation keys (empty = acceptable).
 */
export function passwordProblems(password: unknown, config: Pick<AuthConfig, 'passwords'>, email?: string): PasswordProblemDetail[] {
  if (typeof password !== 'string' || password === '') return [{ key: 'auth.password.required' }];
  const min = config.passwords.minLength;
  const problems: PasswordProblemDetail[] = checkPassword(password, { minLength: min }).map((key) =>
    key === 'auth.password.too_short' ? { key, params: { min } } : { key },
  );
  if (email !== undefined && password.trim().toLowerCase() === email.trim().toLowerCase()) problems.push({ key: 'auth.password.same_as_email' });
  return problems;
}
