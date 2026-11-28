import { AppError } from '@solobrand/core';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** True when `name` is a plain SQL identifier (no quotes, spaces, dots or punctuation). */
export function isIdentifier(name: unknown): name is string {
  return typeof name === 'string' && IDENTIFIER.test(name);
}

/**
 * Validates and double-quotes an identifier. `table.column` is accepted (each part validated).
 * Anything else throws: a column name can never carry SQL.
 */
export function quoteIdentifier(name: unknown): string {
  if (typeof name !== 'string') throw new AppError('internal', 'db.errors.invalid_identifier');
  const parts = name.split('.');
  if (parts.length > 2 || !parts.every((p) => IDENTIFIER.test(p))) {
    throw new AppError('internal', 'db.errors.invalid_identifier');
  }
  return parts.map((p) => `"${p}"`).join('.');
}
