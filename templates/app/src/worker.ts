/**
 * The Worker entry. Like Laravel's `public/index.php`: it only hands the
 * request to the HTTP kernel. Nothing to write here.
 */
import { pruneActions } from '@solobrand/actions';
import { pruneAuth } from '@solobrand/auth';
import { dbTokens } from '@solobrand/db';
import type { Kernel } from '@solobrand/http';
import { flushPlatformOutboxOf, readAppCurrency, refreshExchangeRatesOf } from '@solobrand/platform';
import { runPluginTasks } from '@solobrand/plugins';
import spec from '../app.json';
import { kernel } from '../app/kernel.js';
import { hostCurrencies, plugins } from '../app/plugins.generated.js';
import { createApp } from '../bootstrap/app.js';

type Env = Readonly<Record<string, unknown>>;

/** The daily cron of wrangler.jsonc that prunes auth rows. */
const PRUNE_CRON = '17 3 * * *';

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
  // The crons in wrangler.jsonc (`triggers.crons`). Every 5 minutes: CRM events that could
  // not be delivered at once leave the outbox. Once a day (PRUNE_CRON): expired sessions,
  // ended throttle windows and spent links leave the database, so it does not grow forever;
  // and the exchange rates of the app's currencies are refreshed from SoloBrand (fx.rates): the
  // host's `currency` part when the app has one (the owner changes them in the panel), else
  // app.json's `currency`, which is only the default.
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
    const app = createApp(env);
    const jobs: Promise<unknown>[] = [flushPlatformOutboxOf(app)];
    if (controller.cron === PRUNE_CRON) {
      jobs.push(pruneAuth(app));
      jobs.push(pruneActions(app));
      // The database is resolved after the app boots (refreshExchangeRatesOf boots it first).
      jobs.push(refreshExchangeRatesOf(app, () => (app.has(dbTokens.database) ? app.make(dbTokens.database) : null), readAppCurrency(spec), hostCurrencies));
    }
    // On every tick, the due scheduled tasks of the active plugins (P24-127): plugins add no crons.
    jobs.push(runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON }));
    ctx.waitUntil(Promise.all(jobs).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
