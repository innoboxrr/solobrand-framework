/** Runs middleware in order around a final handler; `next()` runs at most once. */
import { AppError } from '@solobrand/core';
import type { HttpContext, Middleware } from '../contracts.js';

export function runPipeline(middleware: readonly Middleware[], ctx: HttpContext, final: () => Promise<Response>): Promise<Response> {
  const dispatch = async (i: number): Promise<Response> => {
    const mw = middleware[i];
    if (!mw) return final();
    let called = false;
    const res = await mw(ctx, () => {
      if (called) return Promise.reject(new AppError('internal', 'errors.next_called_twice'));
      called = true;
      return dispatch(i + 1);
    });
    if (!(res instanceof Response)) throw new AppError('internal', 'errors.middleware_no_response');
    return res;
  };
  return dispatch(0);
}
