/**
 * Like Laravel's `app/Http/Kernel.php`: the global middleware, the named
 * middleware and the routes. `src/worker.ts` and the tests both use it.
 *
 * Order of the global middleware matters: secure headers wrap everything
 * (errors included), CORS answers preflights before anything else runs,
 * then the session cookie and its CSRF check.
 */
import { authMiddlewareMap, authRoutes, resolveAuthConfig } from '@solobrand/auth';
import { cors, createKernel, secureHeaders, type Kernel, type Middleware } from '@solobrand/http';
import { createApp } from '../bootstrap/app.js';
import { authConfig, corsConfig } from '../config/index.js';
import { appMiddleware } from './http/middleware/index.js';
import { apiRoutes } from './routes/api.js';
import { registerRoutes } from './routes/index.js';

export function kernel(env: Record<string, unknown>): Kernel {
  const app = createApp(env);
  const auth = resolveAuthConfig([app.config.section(authConfig)], env);
  const corsSettings = app.config.section(corsConfig);

  const middleware: Record<string, Middleware> = {
    'secure-headers': secureHeaders(),
    ...authMiddlewareMap(auth),
    ...appMiddleware,
  };
  const global = ['secure-headers'];
  // Same-origin by default: with no origins configured there is no CORS at all.
  if (corsSettings.origins.length > 0) {
    middleware['cors'] = cors({ origins: corsSettings.origins, credentials: corsSettings.credentials, maxAge: corsSettings.maxAge });
    global.push('cors');
  }
  global.push('auth.cookies', 'auth.csrf');

  return createKernel({
    app,
    routes: (router) => {
      // /auth/*: register, login, logout, forgot/reset password, verify e-mail, me, csrf.
      authRoutes(router, { verificationRequired: auth.verification.required });
      // Your own routes (written by hand).
      apiRoutes(router);
      // The routes app.json generates (`sb generate`).
      registerRoutes(router);
    },
    middleware,
    global,
  });
}
