/** The runner of plugins' scheduled tasks (types and checks in ./scheduled.ts), P24-127. */
import { SCHEDULE_TICK, type ScheduleTick } from '@solobrand/actions';
import type { Application } from '@solobrand/core';
import type { PluginSet } from './compose.js';
import { pluginsToken } from './provider.js';
import { DEFAULT_DAILY_CRON, isDue, type PluginTask, type PluginTasksResult, type RunPluginTasksOptions, type SchedulerTick } from './scheduled.js';

/**
 * Runs, one after another in dependency order, every task that is due on this tick and whose plugin
 * is active. Never throws: the cron's other jobs must not depend on a plugin's task. It also tells the
 * app of the tick (`SCHEDULE_TICK` on `app.events`): its automations listen to it.
 */
export async function runPluginTasks(app: Application, set: PluginSet, tick: SchedulerTick, options: RunPluginTasksOptions = {}): Promise<PluginTasksResult> {
  const at = new Date(tick.scheduledTime);
  const result = await runDue(app, set, tick, at, options);
  // An app that did not boot has nobody listening; a listener that throws is logged by the bus.
  if (app.booted) await app.events.emit<ScheduleTick>(SCHEDULE_TICK, { at, daily: tick.cron === (options.dailyCron ?? DEFAULT_DAILY_CRON) });
  return result;
}

async function runDue(app: Application, set: PluginSet, tick: SchedulerTick, at: Date, options: RunPluginTasksOptions): Promise<PluginTasksResult> {
  const ran: string[] = [];
  const inactive: string[] = [];
  const failed: string[] = [];
  const due: { id: string; task: PluginTask }[] = [];
  for (const [id, entry] of set.entries) {
    for (const task of entry.scheduled ?? []) if (isDue(task.every, tick, options.dailyCron)) due.push({ id, task });
  }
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
