import { describe, expect, it } from 'vitest';
import { AppError, STATUS, err, ok, token } from './index.js';

describe('core F0 primitives', () => {
  it('wraps values and errors', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    expect(err('x')).toEqual({ ok: false, error: 'x' });
  });

  it('maps every error code to one status', () => {
    expect(new AppError('validation_failed').status).toBe(422);
    expect(new AppError('not_found').messageKey).toBe('errors.not_found');
    expect(Object.keys(STATUS)).toHaveLength(12);
    expect(new AppError('unsupported_media_type').status).toBe(415);
  });

  it('makes distinct tokens even with the same name', () => {
    expect(token('a')).not.toBe(token('a'));
  });
});
