import type { Method, RateLimit } from '../contracts.js';

/** `ctx.locals.get(routeKey)`: the matched route (name, pattern). */
export const routeKey: unique symbol = Symbol('http.route');
/**
 * `ctx.locals.get(throttleKey)`: the limiter the `throttle` middleware must
 * apply now. The kernel sets it right before calling that middleware.
 */
export const throttleKey: unique symbol = Symbol('http.throttle');

/** The name of the middleware that enforces `route.throttle(name)`. */
export const THROTTLE_MIDDLEWARE = 'throttle';

export interface RouteInfo {
  readonly name: string | null;
  readonly pattern: string;
  readonly method: Method;
  /** The named middleware the route runs (its groups' first), as written: `auth`, `scope:orders:read`… */
  readonly middleware: readonly string[];
}

export interface ThrottleInfo {
  readonly name: string;
  readonly limit: RateLimit;
}
