/**
 * Scheduled tasks of a plugin (P24-127): abandoned carts, stock alerts, payment reconciliation…
 *
 * A plugin declares them in its app entry (`scheduled`), with how often they run. The app's cron
 * (`src/worker.ts` → `scheduled`) calls `runPluginTasks(app, plugins, controller)` on every tick,
 * and a task runs only when it is due AND its plugin is active. A plugin never adds a cron to
 * wrangler.jsonc: it rides the app's two (every 5 minutes, and the daily one).
 *
 *   export default defineAppPlugin({
 *     scheduled: [{ name: 'abandoned-carts', every: 'hourly', run: (app) => remindAbandonedCarts(app) }],
 *   });
 */
import type { Application } from '@solobrand/core';
import type { ManifestIssue } from './manifest.js';

/**
 * How often a task runs, on the app's crons: `every_5_minutes` on each 5-minute tick, `hourly` on
 * the first 5-minute tick of each hour (UTC), `daily` on the daily cron.
 */
export type TaskFrequency = 'every_5_minutes' | 'hourly' | 'daily';

export const TASK_FREQUENCIES: readonly TaskFrequency[] = ['every_5_minutes', 'hourly', 'daily'];

export interface PluginTask {
  /** kebab-case, unique within the plugin: it names the task in the logs (`<plugin id>:<name>`). */
  readonly name: string;
  readonly every: TaskFrequency;
  /** The app is booted. A throw is logged and never stops the other tasks. `at` is the tick's time. */
  run(app: Application, at: Date): void | Promise<void>;
}

/** What the cron passes (a Workers `ScheduledController` is one). */
export interface SchedulerTick {
  readonly cron: string;
  /** Milliseconds since the epoch. */
  readonly scheduledTime: number;
}

export interface RunPluginTasksOptions {
  /** The app's daily cron in wrangler.jsonc (the template's `PRUNE_CRON`). Default `'17 3 * * *'`. */
  readonly dailyCron?: string;
}

export interface PluginTasksResult {
  /** `<plugin id>:<task>` that ran and finished. */
  readonly ran: readonly string[];
  /** Due but its plugin is inactive. */
  readonly inactive: readonly string[];
  /** Threw (logged as `plugins.task_failed`). */
  readonly failed: readonly string[];
}

export const DEFAULT_DAILY_CRON = '17 3 * * *';

const TASK_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether a task of this frequency runs on this tick. */
export function isDue(every: TaskFrequency, tick: SchedulerTick, dailyCron = DEFAULT_DAILY_CRON): boolean {
  const daily = tick.cron === dailyCron;
  if (every === 'daily') return daily;
  if (daily) return false; // the daily cron is its own invocation: the 5-minute tasks already ran on theirs
  if (every === 'every_5_minutes') return true;
  return new Date(tick.scheduledTime).getUTCMinutes() < 5;
}

/** The composition's check of a plugin's `scheduled` (names, frequencies, a function to run). */
export function checkScheduled(id: string, tasks: unknown): ManifestIssue[] {
  if (tasks === undefined) return [];
  const path = `${id}.scheduled`;
  if (!Array.isArray(tasks)) return [{ path, key: 'plugins.compose.scheduled_invalid', params: { id, task: '' } }];
  const issues: ManifestIssue[] = [];
  const seen = new Set<string>();
  tasks.forEach((t: unknown, i) => {
    const task = (typeof t === 'object' && t !== null ? t : {}) as Partial<Record<'name' | 'every' | 'run', unknown>>;
    const name = typeof task.name === 'string' ? task.name : `#${i}`;
    const ok = typeof task.name === 'string' && TASK_NAME.test(task.name) && task.name.length <= 64 && TASK_FREQUENCIES.includes(task.every as TaskFrequency) && typeof task.run === 'function';
    if (!ok) issues.push({ path: `${path}.${i}`, key: 'plugins.compose.scheduled_invalid', params: { id, task: name } });
    else if (seen.has(name)) issues.push({ path: `${path}.${i}`, key: 'plugins.compose.scheduled_duplicate', params: { id, task: name } });
    seen.add(name);
  });
  return issues;
}
