/**
 * Runs middleware in order around a final handler; `next()` runs at most once.
 *
 * With `render`, whatever the inner steps throw comes back from `next()` as a
 * rendered Response, so every outer middleware (secureHeaders above all) still
 * decorates it (SEC-008). Only the outermost step's own throw escapes.
 */
import { AppError } from '@solobrand/core';
import type { HttpContext, Middleware } from '../contracts.js';

export function runPipeline(
  middleware: readonly Middleware[],
  ctx: HttpContext,
  final: () => Promise<Response>,
  render?: (error: unknown) => Response,
): Promise<Response> {
  const dispatch = async (i: number): Promise<Response> => {
    const mw = middleware[i];
    if (!mw) return final();
    let called = false;
    const res = await mw(ctx, () => {
      if (called) return Promise.reject(new AppError('internal', 'errors.next_called_twice'));
      called = true;
      const inner = dispatch(i + 1);
      return render ? inner.catch(render) : inner;
    });
    if (!(res instanceof Response)) throw new AppError('internal', 'errors.middleware_no_response');
    return res;
  };
  return dispatch(0);
}
