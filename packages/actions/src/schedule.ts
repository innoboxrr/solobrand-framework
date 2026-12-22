/** The app's cron, inside the app: `runPluginTasks` (`@solobrand/plugins`) says it on a tick with something to do. */
import { cronPeek } from '@solobrand/platform';
import { AUTOMATION_RUNS_TABLE, AUTOMATIONS_TABLE, WAITING_DAYS } from './automations/store.js';

export const SCHEDULE_TICK = 'schedule.tick';

export interface ScheduleTick {
  readonly at: Date;
  /** The daily cron, the one that prunes. */
  readonly daily: boolean;
}

/**
 * Whether the app's automations have something for this tick — a schedule whose hour came, a run in the
 * queue, one that was cut or that nobody answered — asked to D1 without booting the app. Null: it cannot tell.
 */
export async function automationsDue(env: Readonly<Record<string, unknown>>, at: Date, now: Date): Promise<boolean | null> {
  const iso = at.toISOString();
  return cronPeek(
    env,
    `SELECT 1 AS due WHERE EXISTS (SELECT 1 FROM ${AUTOMATIONS_TABLE} WHERE enabled = 1 AND ((fires_on = 'hourly' AND last_slot IS NOT ?) OR (fires_on = 'daily' AND hour <= ? AND last_slot IS NOT ?)))
     OR EXISTS (SELECT 1 FROM ${AUTOMATION_RUNS_TABLE} WHERE status IN ('queued', 'running') AND next_at <= ?)
     OR EXISTS (SELECT 1 FROM ${AUTOMATION_RUNS_TABLE} WHERE status = 'waiting' AND created_at <= ?)`,
    [iso.slice(0, 13), at.getUTCHours(), iso.slice(0, 10), now.getTime(), now.getTime() - WAITING_DAYS * 86_400_000],
  );
}
