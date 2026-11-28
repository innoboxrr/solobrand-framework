import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/client.js';
import { createT } from '../i18n/index.js';
import { describeFailure, isEmailLike } from './forms.js';

const t = createT('en');

describe('describeFailure', () => {
  it('an unknown throw is the generic text', () => {
    expect(describeFailure(new Error('stack trace here'), t, [])).toEqual({ form: 'Something went wrong. Try again.', fields: {} });
  });

  it('first message per visible field; empty lists skipped', () => {
    const e = new ApiClientError(422, 'validation_failed', 'Invalid.', { errors: { email: ['A', 'B'], password: [] } });
    expect(describeFailure(e, t, ['email', 'password'])).toEqual({ form: null, fields: { email: 'A' } });
  });

  it('server words only for the codes whose message is the point; a bare key falls back to ours', () => {
    expect(describeFailure(new ApiClientError(401, 'unauthenticated', 'Sign in, please.'), t, []).form).toBe('Sign in, please.');
    expect(describeFailure(new ApiClientError(422, 'validation_failed', 'errors.validation_failed'), t, []).form).toBe('Check the highlighted fields.');
    expect(describeFailure(new ApiClientError(403, 'forbidden', 'Policy PostPolicy@update denied'), t, []).form).toBe('You are not allowed to do this.');
  });
});

describe('isEmailLike', () => {
  it('a light shape check (the server decides)', () => {
    expect(isEmailLike(' a@b.co ')).toBe(true);
    expect(isEmailLike('a@b')).toBe(false);
    expect(isEmailLike('a b@c.co')).toBe(false);
  });
});
