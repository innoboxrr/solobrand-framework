/**
 * Like Laravel's `app/Http/Kernel.php`: the global middleware, the named
 * middleware and the routes. `src/worker.ts` and the tests both use it.
 *
 * Service providers contribute too, through the http KernelRegistry:
 * `authProvider()` mounts `/auth/*` (register, login, logout, password reset,
 * e-mail verification, me, csrf, API tokens), the middleware `auth`,
 * `auth:session`, `auth:token`, `verified`, `guest`, `scope:<name>`, and the
 * globals `auth.cookies` → `auth.csrf`, which run after the ones listed here:
 * secure headers wrap everything (errors included), CORS answers preflights
 * before anything else runs, then the session cookie and its CSRF check.
 */
import { cors, createKernel, secureHeaders, type Kernel, type Middleware } from '@solobrand/http';
import { platformExecutionToken } from '@solobrand/platform';
import { createApp } from '../bootstrap/app.js';
import { corsConfig } from '../config/index.js';
import { appMiddleware } from './http/middleware/index.js';
import { apiRoutes } from './routes/api.js';
import { registerRoutes } from './routes/index.js';
import { solobrandRoutes } from './routes/solobrand.js';

export function kernel(env: Record<string, unknown>): Kernel {
  const app = createApp(env);
  const corsSettings = app.config.section(corsConfig);

  const middleware: Record<string, Middleware> = {
    'secure-headers': secureHeaders(),
    // The request's ExecutionContext for the platform client: events go out in waitUntil.
    'platform-execution': async (ctx, next) => {
      ctx.container.instance(platformExecutionToken, ctx.execution);
      return next();
    },
    ...appMiddleware,
  };
  const global = ['secure-headers', 'platform-execution'];
  // Same-origin by default: with no origins configured there is no CORS at all.
  if (corsSettings.origins.length > 0) {
    middleware['cors'] = cors({ origins: corsSettings.origins, credentials: corsSettings.credentials, maxAge: corsSettings.maxAge });
    global.push('cors');
  }

  return createKernel({
    app,
    routes: (router) => {
      // Your own routes (written by hand).
      apiRoutes(router);
      // The routes app.json generates (`sb generate`).
      registerRoutes(router);
      // The doors SoloBrand and your users' AI reach the app's actions by (door B is born off).
      solobrandRoutes(router);
    },
    middleware,
    global,
  });
}
