export type * from './contracts.js';
export { FormRequest } from './contracts.js';
import type { Envelope } from './contracts.js';

export { httpTokens } from './kernel/tokens.js';
export { createKernel } from './kernel/kernel.js';
export { routeKey, throttleKey, THROTTLE_MIDDLEWARE, type RouteInfo, type ThrottleInfo } from './kernel/keys.js';
export { throttle } from './kernel/throttle.js';
export { validatorToken } from './kernel/form-request.js';
export { httpMessages, registerHttpMessages } from './kernel/messages.js';
export { createRouter } from './router/router.js';
export { createContext, DEFAULT_MAX_BODY, type CreateContextOptions } from './context/context.js';
export * from './security/index.js';

/** `{ data, message?, meta? }` with a status. Implemented here: it is the contract. */
export function respond<T>(data: T, status = 200, extra: Omit<Envelope<T>, 'data'> = {}): Response {
  return Response.json({ data, ...extra } satisfies Envelope<T>, { status });
}
