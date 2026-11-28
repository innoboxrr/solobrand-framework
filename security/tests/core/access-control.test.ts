/** T-AC-3 — a FormRequest that forgets authorize() is closed. */
import { describe, expect, it } from 'vitest';
import type { HttpContext } from '@solobrand/http';
import { FormRequest } from '../targets.js';
import { ctx } from '../helpers/context.js';

class ForgotAuthorize extends FormRequest {
  handle() {
    return { secret: true };
  }
}

describe('closed by default (T-AC-3)', () => {
  it('authorize() defaults to false', async () => {
    expect(await new ForgotAuthorize().authorize(ctx() as HttpContext)).toBe(false);
  });

  it('rules() defaults to none, so no body field reaches handle()', async () => {
    expect(await new ForgotAuthorize().rules(ctx())).toEqual({});
  });

  // T-AC-3 end to end (403, handle() never runs): tests/http/kernel.test.ts.
});
