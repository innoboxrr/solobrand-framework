/**
 * The `throttle` middleware behind `route.throttle('login')`: it applies the
 * limiter the kernel names in `ctx.locals`, with the security sub-front's
 * `rateLimit` over the store you give (D1 in production).
 *
 *   createKernel({ …, limiters: { login: { max: 5, perSeconds: 60 } },
 *                  middleware: { throttle: throttle(new D1RateLimitStore(env.DB)) } })
 */
import { AppError } from '@solobrand/core';
import type { Middleware } from '../contracts.js';
import { rateLimit, type RateLimitStore } from '../security/index.js';
import { throttleKey, type ThrottleInfo } from './keys.js';

export function throttle(store: RateLimitStore, options: { readonly now?: () => number } = {}): Middleware {
  const byName = new Map<string, Middleware>();
  return (ctx, next) => {
    const info = ctx.locals.get(throttleKey) as ThrottleInfo | undefined;
    // Used by name without `.throttle(limiter)`: refuse rather than pass unthrottled.
    if (!info) return Promise.reject(new AppError('internal', 'errors.throttle_without_limiter'));
    let mw = byName.get(info.name);
    if (!mw) {
      mw = rateLimit(info.limit, store, { name: info.name, ...(options.now ? { now: options.now } : {}) });
      byName.set(info.name, mw);
    }
    return mw(ctx, next);
  };
}
