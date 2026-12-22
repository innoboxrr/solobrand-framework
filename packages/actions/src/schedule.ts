/** The app's cron, inside the app: `runPluginTasks` (`@solobrand/plugins`) says it on every tick. */
export const SCHEDULE_TICK = 'schedule.tick';

export interface ScheduleTick {
  readonly at: Date;
  /** The daily cron, the one that prunes. */
  readonly daily: boolean;
}
