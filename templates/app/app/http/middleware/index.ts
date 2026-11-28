/**
 * Your named middleware, like Laravel's `$middlewareAliases`. Use them on a
 * route or a group: `router.get('/x', Handler).middleware('auth', 'json-only')`.
 *
 * The framework's own (auth, auth:session, auth:token, verified, guest,
 * scope:<s>, secure-headers, cors) are already registered in app/kernel.ts.
 */
import type { Middleware } from '@solobrand/http';
import { jsonOnly } from './jsonOnly.js';

export const appMiddleware: Readonly<Record<string, Middleware>> = {
  'json-only': jsonOnly,
};
