export type * from './contracts.js';
export { FormRequest } from './contracts.js';
import type { Envelope } from './contracts.js';

export { httpTokens } from './kernel/tokens.js';
export { createKernel, readyKernel } from './kernel/kernel.js';
export { BUILT_FILES, builtFile } from './kernel/built-files.js';
export { routeKey, throttleKey, THROTTLE_MIDDLEWARE, type RouteInfo, type ThrottleInfo } from './kernel/keys.js';
export { throttle } from './kernel/throttle.js';
export { createKernelRegistry, kernelRegistry, kernelRegistryToken, type KernelRegistry, type MiddlewareFactory, type RoutesOptions } from './kernel/registry.js';
export { validatorToken, validationLookupToken, databaseLookup, guardFormRequest, runFormRequest, type ValidationLookup, type LookupDatabase } from './kernel/form-request.js';
export { httpMessages, registerHttpMessages } from './kernel/messages.js';
export { clientErrorsProvider, parseClientError, parseSentryDsn, sentryEnvelope, withoutQuery, CLIENT_ERRORS_PATH, SENTRY_DSN_BINDING, type ClientErrorReport, type ClientErrorsOptions } from './kernel/client-errors.js';
export { createRouter } from './router/router.js';
export { createContext, DEFAULT_MAX_BODY, MAX_ROUTE_BODY, type CreateContextOptions } from './context/context.js';
export {
  TEST_PRINCIPAL_HEADER,
  TEST_KEY_HEADER,
  TESTING_FLAG,
  TESTING_KEY,
  generateTestKey,
  encodeTestPrincipal,
  testHookEnabled,
  testKeyAcceptable,
  isLocalOrigin,
  testHookWarning,
  readTestPrincipal,
  testPrincipalMiddleware,
} from './context/test-principal.js';
export * from './security/index.js';

/** `{ data, message?, meta? }` with a status. Implemented here: it is the contract. */
export function respond<T>(data: T, status = 200, extra: Omit<Envelope<T>, 'data'> = {}): Response {
  return Response.json({ data, ...extra } satisfies Envelope<T>, { status });
}
