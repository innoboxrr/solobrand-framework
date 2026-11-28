import { AppError } from '@solobrand/core';
import type { Cast, Primitive, Row } from '../contracts.js';
import { encodeValue } from '../query/builder.js';

function invalid(column: string, cast: Cast, key = 'db.errors.cast_invalid'): AppError {
  return new AppError('validation_failed', 'db.errors.cast_invalid', {
    params: { column, cast },
    errors: { [column]: [key] },
  });
}

/** App side → column: what the model writes for `value` under `cast`. Invalid values throw `validation_failed`. */
export function encodeCast(column: string, cast: Cast | undefined, value: unknown): Primitive {
  if (value === null || value === undefined) return null;
  switch (cast) {
    case undefined:
      return encodeValue(value);
    case 'integer':
      if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
      if (typeof value === 'string' && /^-?\d{1,15}$/.test(value)) return Number(value);
      throw invalid(column, cast);
    case 'money':
      // Minor units only: 12.5 is a bug (floats for money), not something to round.
      if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
      throw invalid(column, cast, 'db.errors.money_not_integer');
    case 'boolean':
      if (value === true || value === 1) return 1;
      if (value === false || value === 0) return 0;
      throw invalid(column, cast);
    case 'datetime': {
      const date = value instanceof Date ? value : typeof value === 'string' || typeof value === 'number' ? new Date(value) : null;
      if (!date || Number.isNaN(date.getTime())) throw invalid(column, cast);
      return date.toISOString();
    }
    case 'json': {
      let text: string | undefined;
      try {
        text = JSON.stringify(value);
      } catch {
        throw invalid(column, cast);
      }
      if (text === undefined) throw invalid(column, cast);
      return text;
    }
    case 'string':
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
      throw invalid(column, cast);
  }
}

/** Column → app side. Values that do not decode are returned as stored rather than lost. */
export function decodeCast(cast: Cast | undefined, value: unknown): unknown {
  if (value === null || value === undefined || cast === undefined) return value;
  switch (cast) {
    case 'integer':
    case 'money': {
      const n = typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : Number(value);
      return Number.isFinite(n) ? n : value;
    }
    case 'boolean':
      return value === 1 || value === true || value === '1';
    case 'datetime': {
      if (value instanceof Date) return value;
      if (typeof value !== 'string' && typeof value !== 'number') return value;
      const d = new Date(value);
      return Number.isNaN(d.getTime()) ? value : d;
    }
    case 'json':
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return value;
      }
    case 'string':
      return String(value);
  }
}

export function encodeRow(casts: Readonly<Record<string, Cast>>, values: Readonly<Record<string, unknown>>): Record<string, Primitive> {
  const out: Record<string, Primitive> = {};
  for (const [column, value] of Object.entries(values)) {
    if (value === undefined) continue;
    out[column] = encodeCast(column, casts[column], value);
  }
  return out;
}

export function decodeRow(casts: Readonly<Record<string, Cast>>, row: Row): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) out[column] = decodeCast(casts[column], value);
  return out;
}
