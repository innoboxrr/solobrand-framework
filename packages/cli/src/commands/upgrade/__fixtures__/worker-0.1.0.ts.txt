/**
 * The Worker entry. Like Laravel's `public/index.php`: it only hands the
 * request to the HTTP kernel. Nothing to write here.
 */
import { pruneAuth } from '@solobrand/auth';
import type { Kernel } from '@solobrand/http';
import { kernel } from '../app/kernel.js';
import { createApp } from '../bootstrap/app.js';

type Env = Readonly<Record<string, unknown>>;

// One kernel per isolate (and per env object): the app boots once, not per request.
let cached: { env: Env; kernel: Kernel } | null = null;

function kernelFor(env: Env): Kernel {
  if (cached === null || cached.env !== env) cached = { env, kernel: kernel(env) };
  return cached.kernel;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return kernelFor(env).fetch(request, env, ctx);
  },
  // The cron in wrangler.jsonc (`triggers.crons`): expired sessions, ended throttle
  // windows and spent links leave the database, so it does not grow forever.
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    ctx.waitUntil(pruneAuth(createApp(env)).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
