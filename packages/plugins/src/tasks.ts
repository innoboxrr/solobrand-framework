/** The runner of plugins' scheduled tasks (types and checks in ./scheduled.ts), P24-127. */
import { automationsDue, SCHEDULE_TICK, type ScheduleTick } from '@solobrand/actions';
import { applicationIn, type Application } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { pruneRateLimits, readyKernel } from '@solobrand/http';
import type { PluginSet } from './compose.js';
import { appMiddlewareOf, d1Of } from './limits.js';
import { mountPluginRoutes, pluginsToken } from './provider.js';
import { oneRunToken, pluginsLackingToken } from './provider-token.js';
import { DEFAULT_DAILY_CRON, isDue, type PluginTask, type PluginTasksResult, type RunPluginTasksOptions, type SchedulerTick } from './scheduled.js';

/**
 * Runs, one after another in dependency order, every task that is due on this tick and whose plugin
 * is active. Never throws: the cron's other jobs must not depend on a plugin's task. It also tells the
 * app of the tick (`SCHEDULE_TICK` on `app.events`): its automations listen to it. With no task due and
 * nothing for the automations, it does not even boot the app: one question to D1 is the whole tick.
 */
export async function runPluginTasks(app: Application, set: PluginSet, tick: SchedulerTick, options: RunPluginTasksOptions = {}): Promise<PluginTasksResult> {
  const at = new Date(tick.scheduledTime);
  const daily = tick.cron === (options.dailyCron ?? DEFAULT_DAILY_CRON);
  const due: { id: string; task: PluginTask }[] = [];
  for (const [id, entry] of set.entries) {
    for (const task of entry.scheduled ?? []) if (isDue(task.every, tick, options.dailyCron)) due.push({ id, task });
  }
  if (due.length === 0 && !daily && !app.booted && (await automationsDue(app.env, at, app.clock.now())) === false) return { ran: [], inactive: [], failed: [] };
  await app.boot().catch(() => undefined); // it logs why; runDue refuses below
  if (daily) await purgeCounters(app);
  if (set.kernel !== undefined) {
    // Only the kernel knows whether the app has what a plugin's routes name (P24-325). One that does not
    // start runs no tasks, and hears no tick. A kernel that cannot be built serves nothing: nothing runs.
    try {
      await app.boot();
      const running = await readyKernel(await set.kernel(app.env));
      for (const [id, names] of running.make(pluginsLackingToken)) app.make(pluginsLackingToken).set(id, names);
    } catch (error) {
      app.logger.error('plugins.tasks_unavailable', { error: error instanceof Error ? error.message : 'unknown' });
      return { ran: [], inactive: [], failed: due.map((d) => `${d.id}:${d.task.name}`) };
    }
  } else if (app.has(pluginsLackingToken)) {
    // No kernel to ask: a composition written before it carried one (`sb generate` adds it), or by hand.
    // A plugin that needs something of the app may lack it, so it is off for this tick, and it is said.
    for (const [id, entry] of set.entries) {
      const names = appMiddlewareOf((r) => mountPluginRoutes(set, id, entry, (routes) => routes(r)));
      if (names.length === 0) continue;
      app.make(pluginsLackingToken).set(id, names);
      app.logger.error('plugins.tasks_unknown', { plugin: id, unknown: names.join(', ') });
    }
  }
  // The whole tick sees the plugins as they were when it began, and none of it is kept for the next (P24-317).
  const container = app.scope();
  container.instance(oneRunToken, true);
  const run = applicationIn(app, container);
  const result = await runDue(run, due, at);
  // An app that did not boot has nobody listening; a listener that throws is logged by the bus.
  if (app.booted) await run.events.emit<ScheduleTick>(SCHEDULE_TICK, { at, daily });
  return result;
}

/** Once a day, the rate limiters' counters whose window is over (P24-329). Here because every app's cron already comes through. */
async function purgeCounters(app: Application): Promise<void> {
  if (!app.booted || !app.has(dbTokens.database)) return;
  try {
    const { deleted, more } = await pruneRateLimits(d1Of(() => app.make(dbTokens.database)), app.clock.now().getTime());
    if (more) app.logger.warn('plugins.rate_limits_left', { deleted });
  } catch (error) {
    app.logger.error('plugins.rate_limits_purge_failed', { error: error instanceof Error ? error.message : 'unknown' });
  }
}

async function runDue(app: Application, due: readonly { id: string; task: PluginTask }[], at: Date): Promise<PluginTasksResult> {
  const ran: string[] = [];
  const inactive: string[] = [];
  const failed: string[] = [];
  let active: Set<string>;
  try {
    await app.boot();
    if (due.length === 0) return { ran, inactive, failed };
    active = new Set(await app.make(pluginsToken).active());
  } catch (error) {
    app.logger.error('plugins.tasks_unavailable', { error: error instanceof Error ? error.message : 'unknown' });
    return { ran, inactive, failed: due.map((d) => `${d.id}:${d.task.name}`) };
  }
  for (const { id, task } of due) {
    const label = `${id}:${task.name}`;
    if (!active.has(id)) {
      inactive.push(label);
      continue;
    }
    try {
      await task.run(app, at);
      ran.push(label);
    } catch (error) {
      failed.push(label);
      app.logger.error('plugins.task_failed', { task: label, error: error instanceof Error ? error.message : 'unknown' });
    }
  }
  return { ran, inactive, failed };
}
