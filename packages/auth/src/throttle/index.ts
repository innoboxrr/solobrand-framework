import type { Clock } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import { sha256Hex } from '../crypto/index.js';

/**
 * A fixed-window counter in `auth_attempts(key, attempts, reset_at)`.
 *
 * - `hit()` counts one attempt; the window starts at the first hit and lasts
 *   `decaySeconds` (decay). Atomic: one upsert, safe under concurrency.
 * - `tooManyAttempts()` is true once `maxAttempts` hits fall in the window
 *   (lockout) and stays true until the window ends, whatever is tried.
 * - Keys are stored as SHA-256 digests: no e-mail or IP sits in the table.
 */
export interface ThrottleOptions {
  readonly maxAttempts: number;
  readonly decaySeconds: number;
}

export class Throttle {
  constructor(
    private readonly db: Database,
    private readonly clock: Clock,
    private readonly options: ThrottleOptions,
  ) {}

  static async key(...parts: readonly (string | number | null)[]): Promise<string> {
    return sha256Hex(parts.map((p) => (p === null ? '' : String(p))).join('\u0000'));
  }

  /**
   * Counts one attempt and returns the count INCLUDING it, from the same
   * statement (`RETURNING`): callers compare with `>` and never check first
   * (hit-first, AUD-25), so N concurrent callers see N distinct counts.
   */
  async hit(key: string): Promise<number> {
    const now = this.clock.now();
    const nowIso = now.toISOString();
    const resetIso = new Date(now.getTime() + this.options.decaySeconds * 1000).toISOString();
    const row = await this.db.first<{ attempts: number }>(
      `INSERT INTO auth_attempts (key, attempts, reset_at) VALUES (?, 1, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE WHEN auth_attempts.reset_at <= ? THEN 1 ELSE auth_attempts.attempts + 1 END,
         reset_at = CASE WHEN auth_attempts.reset_at <= ? THEN ? ELSE auth_attempts.reset_at END
       RETURNING attempts`,
      [key, resetIso, nowIso, nowIso, resetIso],
    );
    return row ? Number(row.attempts) : this.attempts(key);
  }

  async attempts(key: string): Promise<number> {
    const row = await this.row(key);
    return row ? row.attempts : 0;
  }

  /** True while a row for `key` exists and has not decayed (used for known-device trust rows). */
  async live(key: string): Promise<boolean> {
    return (await this.row(key)) !== null;
  }

  async tooManyAttempts(key: string, maxAttempts = this.options.maxAttempts): Promise<boolean> {
    const row = await this.row(key);
    return row !== null && row.attempts >= maxAttempts;
  }

  /** Seconds until the window ends (0 when there is none). */
  async availableIn(key: string): Promise<number> {
    const row = await this.row(key);
    if (!row) return 0;
    return Math.max(0, Math.ceil((Date.parse(row.reset_at) - this.clock.now().getTime()) / 1000));
  }

  /** Gives one attempt back (a success on a shared budget, e.g. one IP behind a NAT). */
  async release(key: string): Promise<void> {
    await this.db.execute('UPDATE auth_attempts SET attempts = MAX(attempts - 1, 0) WHERE key = ?', [key]);
  }

  async clear(key: string): Promise<void> {
    await this.db.execute('DELETE FROM auth_attempts WHERE key = ?', [key]);
  }

  /** A live window, or null when there is none or it has decayed. */
  private async row(key: string): Promise<{ attempts: number; reset_at: string } | null> {
    const row = await this.db.first<{ attempts: number; reset_at: string }>(
      'SELECT attempts, reset_at FROM auth_attempts WHERE key = ?',
      [key],
    );
    if (!row || row.reset_at <= this.clock.now().toISOString()) return null;
    return { attempts: Number(row.attempts), reset_at: String(row.reset_at) };
  }
}
