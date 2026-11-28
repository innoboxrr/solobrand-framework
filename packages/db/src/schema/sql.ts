import { AppError } from '@solobrand/core';
import type { Primitive } from '../contracts.js';

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Every table, column and index name goes through here. Names are never
 * user input, but a migration is code that ships to production: a name that
 * is not a plain identifier is refused instead of being escaped.
 */
export function ident(name: string): string {
  if (typeof name !== 'string' || name.length > 128 || !IDENT.test(name)) {
    throw new AppError('invalid_state', 'db.schema.invalid_identifier', { params: { name: String(name) } });
  }
  return `"${name}"`;
}

/** A DDL literal (DEFAULT). DDL has no bound parameters, so this is the one escaper. */
export function literal(value: Primitive, column: string): string {
  if (value === null) return 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new AppError('invalid_state', 'db.schema.invalid_default', { params: { column } });
    return String(value);
  }
  if (typeof value === 'string') {
    if (value.includes('\u0000')) throw new AppError('invalid_state', 'db.schema.invalid_default', { params: { column } });
    return `'${value.replaceAll("'", "''")}'`;
  }
  throw new AppError('invalid_state', 'db.schema.invalid_default', { params: { column } });
}
