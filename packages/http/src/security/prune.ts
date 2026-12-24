/**
 * The purge of the rate limiters' counters (P24-329): one row per limiter and visitor stays in
 * `sb_rate_limits` (and in `sb_rate_limits_sliding`) after its window ends, and nobody else removes it.
 * For the app's daily cron.
 *
 * A row says when its window began; how long it lasts is in its key (`rateLimitKey`: …|<max>/<seconds>|…).
 * Only a window that is over is deleted, never by age alone: deleting one that still counts would give
 * its visitor the whole limit again. A key of another shape is left where it is.
 */
import { RATE_LIMIT_TABLE, type D1Like } from './rate-limit.js';
import { SLIDING_RATE_LIMIT_TABLE } from './sliding-window.js';

/** Rows one statement deletes at most: a short write, so requests are not kept waiting for D1. */
export const RATE_LIMIT_PRUNE_BATCH = 500;
/** Statements per table and run; what is left waits for the next run. */
export const RATE_LIMIT_PRUNE_BATCHES = 100;
/** Clocks of different isolates disagree a little: a window is over a minute after its end. */
const GRACE_MS = 60_000;

/** `windows`: how many windows a row still counts for (a sliding one weighs the window before, too). */
const sql = (table: string, windows: number): string => `DELETE FROM ${table} WHERE key IN (
  SELECT key FROM (
    SELECT key, window_start, CAST(substr(rest, instr(rest, '%2F') + 3) AS INTEGER) AS seconds FROM (
      SELECT key, window_start, substr(rest, instr(rest, '|') + 1) AS rest FROM (
        SELECT key, window_start, substr(rest, instr(rest, '|') + 1) AS rest FROM (
          SELECT key, window_start, substr(key, instr(key, '|') + 1) AS rest FROM ${table} WHERE key LIKE 'rl%|%|%|%\\%2F%|%' ESCAPE '\\'
        )
      )
    )
  ) WHERE seconds > 0 AND window_start + seconds * ${windows * 1000} <= ? LIMIT ?
)`;

export interface PruneRateLimitsResult {
  readonly deleted: number;
  /** The run stopped at its bound with more to delete. */
  readonly more: boolean;
}

/** Deletes the counters whose window ended before `nowMs`, in bounded batches. A table the app never made is nothing to do. */
export async function pruneRateLimits(db: D1Like, nowMs: number, options: { readonly batch?: number; readonly batches?: number } = {}): Promise<PruneRateLimitsResult> {
  const batch = options.batch ?? RATE_LIMIT_PRUNE_BATCH;
  const batches = options.batches ?? RATE_LIMIT_PRUNE_BATCHES;
  let deleted = 0;
  let more = false;
  for (const [table, windows] of [[RATE_LIMIT_TABLE, 1], [SLIDING_RATE_LIMIT_TABLE, 2]] as const) {
    if ((await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(table).first()) === null) continue;
    let last = batch;
    for (let i = 0; i < batches && last === batch; i++) {
      const done = (await db.prepare(sql(table, windows)).bind(nowMs - GRACE_MS, batch).run()) as { readonly meta?: { readonly changes?: number }; readonly changes?: number } | null;
      last = Number(done?.meta?.changes ?? done?.changes ?? 0);
      deleted += last;
    }
    if (last === batch) more = true;
  }
  return { deleted, more };
}
