/**
 * Everything this suite attacks, in ONE place.
 *
 * Prefer the public entry (`@solobrand/<pkg>`). Some fronts have landed their code in
 * sub-modules that the integrator has not re-exported from the package index yet; those are
 * imported here by path and marked `// not yet re-exported`. When the integrator wires the
 * index, switch the line to the package import — the tests do not change.
 */
export { AppError, deepMerge, createApplication, createLogger, createTranslator, createContainer } from '@solobrand/core';
export { FormRequest } from '@solobrand/http';
export { createValidator, unique, exists, quoteIdentifier } from '@solobrand/validation';

// not yet re-exported from @solobrand/http (F1 http security sub-front)
export {
  csrf,
  cors,
  secureHeaders,
  rateLimit,
  bodyLimit,
  readLimited,
  MemoryRateLimitStore,
  defaultRateLimitKey,
  timingSafeEqual as httpTimingSafeEqual,
} from '../../packages/http/src/security/index.js';

// not yet re-exported from @solobrand/auth (F3 sub-fronts)
export { randomToken, sha256Hex, timingSafeEqual as authTimingSafeEqual } from '../../packages/auth/src/crypto/index.js';
export { Pbkdf2PasswordHasher, checkPassword, MAX_PASSWORD_LENGTH } from '../../packages/auth/src/passwords/index.js';
export {
  createTokenManager,
  createTokenGuard,
  tokenAuthMiddleware,
  scopeMiddleware,
  bearerToken,
  parseToken,
} from '../../packages/auth/src/tokens/index.js';

export { Model, Builder, quoteIdentifier as dbQuoteIdentifier, MAX_PER_PAGE } from '@solobrand/db';
export { createKernel, createRouter, respond } from '@solobrand/http';

// not yet re-exported from @solobrand/auth (F3 sessions / accounts sub-fronts)
export { createSessionManager, SessionGuard } from '../../packages/auth/src/sessions/index.js';
export { DatabaseAccountService, memoryMailer } from '../../packages/auth/src/accounts/index.js';
export { authProvider, authTokens, authRoutes, authMiddlewareMap, resolveAuthConfig } from '@solobrand/auth';

// not yet re-exported from @solobrand/generator (F4 backend pieces)
export { backendPieces } from '../../packages/generator/src/pieces/backend/index.js';
