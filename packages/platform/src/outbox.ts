/**
 * The durable event outbox (AUD-05). `events.emit()` writes the event to the app's own D1
 * BEFORE the first delivery attempt, removes it once SoloBrand took it, and leaves it there
 * when SoloBrand is down. The app's cron (`scheduled`) then calls `flushPlatformOutbox()`,
 * which retries what is due. Rows are keyed by the event id, which is also the
 * `Idempotency-Key`: a row written twice is one row, and an event delivered twice (a flush
 * overlapping a late `waitUntil`) is counted once by SoloBrand.
 *
 * Runtime-pure (Workers): only the `Database` contract, no driver. `@solobrand/db` is a
 * type-only import (an optional peer, like `@solobrand/auth`).
 */
import type { Database, Migration } from '@solobrand/db';
import { createExchangeRatesTable } from './rates.js';

export const OUTBOX_TABLE = 'platform_event_outbox';

/** Run it with the app's migrations (`allMigrations`), after the auth ones. */
export const createPlatformOutboxTable: Migration = {
  name: '2026_11_28_000100_create_platform_event_outbox_table',
  up(schema) {
    schema.create(OUTBOX_TABLE, (t) => {
      t.id();
      t.string('event_id', 128).unique();
      t.string('type', 100);
      // The signed envelope's body (contact + scrubbed data): it stays in the app's own D1
      // only until SoloBrand takes it.
      t.text('body');
      t.integer('attempts').default(0);
      // Unix ms; due rows are the ones at or before now.
      t.integer('next_attempt_at').index();
      t.string('last_error', 64).nullable();
      // Set when it will never be delivered (a 4xx, or MAX_OUTBOX_ATTEMPTS): kept, not deleted, so it can be looked at.
      t.datetime('failed_at').nullable();
      t.datetime('created_at');
    });
  },
  down(schema) {
    schema.dropIfExists(OUTBOX_TABLE);
  },
};

/** Every migration @solobrand/platform needs (the exchange rates' table is in rates.ts). */
export const platformMigrations: readonly Migration[] = [createPlatformOutboxTable, createExchangeRatesTable];

export interface OutboxEvent {
  readonly id: string;
  readonly type: string;
  readonly body: string;
  /** Delivery attempts made so far. */
  readonly attempts: number;
}

/** Where pending events live. `databaseOutbox(db)` is the D1 one; tests may pass their own. */
export interface EventOutbox {
  /** Keeps the event until it is delivered. Writing the same id again changes nothing. */
  save(event: { readonly id: string; readonly type: string; readonly body: string }, now: Date): Promise<void>;
  /** SoloBrand took it: the row goes. */
  delivered(id: string): Promise<void>;
  /** Not taken yet: try again at `at`. */
  retryLater(id: string, attempts: number, at: Date, reason: string): Promise<void>;
  /** Will never be taken (a 4xx or too many attempts): kept with `failed_at`, never retried. */
  failed(id: string, attempts: number, at: Date, reason: string): Promise<void>;
  /** The events due at `now`, oldest first. */
  due(now: Date, limit: number): Promise<OutboxEvent[]>;
  /**
   * What was kept before `before` and never sent is given up: its body — the contact, the data — is erased,
   * and its type, id and dates stay with `failed_at` and the reason `expired`. How many, and since when the
   * oldest. The ones of that age that ended otherwise (refused, or out of tries) lose their body too: nobody will
   * send it, and they are not counted. Without it, nothing expires.
   */
  expire?(before: Date, now: Date): Promise<ExpiredEvents>;
}

export interface ExpiredEvents {
  readonly count: number;
  /** When the oldest was kept (ISO), null when none expired. */
  readonly oldest: string | null;
}

const reasonText = (reason: string): string => reason.slice(0, 64);

/** The outbox on the app's D1 (through `@solobrand/db`'s `Database`). */
export function databaseOutbox(db: Pick<Database, 'execute' | 'select'>): EventOutbox {
  const t = `"${OUTBOX_TABLE}"`;
  return {
    async save(event, now) {
      await db.execute(
        `INSERT INTO ${t} ("event_id", "type", "body", "attempts", "next_attempt_at", "created_at") VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT ("event_id") DO NOTHING`,
        [event.id, event.type, event.body, now.getTime(), now.toISOString()],
      );
    },
    async delivered(id) {
      await db.execute(`DELETE FROM ${t} WHERE "event_id" = ?`, [id]);
    },
    async retryLater(id, attempts, at, reason) {
      await db.execute(`UPDATE ${t} SET "attempts" = ?, "next_attempt_at" = ?, "last_error" = ? WHERE "event_id" = ? AND "failed_at" IS NULL`, [
        attempts,
        at.getTime(),
        reasonText(reason),
        id,
      ]);
    },
    async failed(id, attempts, at, reason) {
      await db.execute(`UPDATE ${t} SET "attempts" = ?, "failed_at" = ?, "last_error" = ? WHERE "event_id" = ?`, [attempts, at.toISOString(), reasonText(reason), id]);
    },
    async expire(before, now) {
      await db.execute(`UPDATE ${t} SET "body" = '' WHERE "failed_at" IS NOT NULL AND "body" <> '' AND "created_at" < ?`, [before.toISOString()]);
      const old = `"failed_at" IS NULL AND "created_at" < ?`;
      const oldest = await db.select<{ at: string | null }>(`SELECT MIN("created_at") AS "at" FROM ${t} WHERE ${old}`, [before.toISOString()]);
      if ((oldest[0]?.at ?? null) === null) return { count: 0, oldest: null };
      // Counted by the statement that marks them: of two ticks at once, one has them.
      const { changes } = await db.execute(`UPDATE ${t} SET "failed_at" = ?, "last_error" = ?, "body" = '' WHERE ${old}`, [now.toISOString(), OUTBOX_EXPIRED, before.toISOString()]);
      return { count: changes, oldest: changes > 0 ? (oldest[0]?.at ?? null) : null };
    },
    async due(now, limit) {
      const rows = await db.select<{ event_id: string; type: string; body: string; attempts: number }>(
        `SELECT "event_id", "type", "body", "attempts" FROM ${t} WHERE "failed_at" IS NULL AND "next_attempt_at" <= ? ORDER BY "next_attempt_at", "id" LIMIT ?`,
        [now.getTime(), Math.max(1, Math.floor(limit))],
      );
      return rows.map((r) => ({ id: r.event_id, type: r.type, body: r.body, attempts: Number(r.attempts) }));
    },
  };
}

/** `last_error` of an event that got too old to send. */
export const OUTBOX_EXPIRED = 'expired';
/**
 * How old a kept event may be and still be sent (72 hours): past it, it would set off the CRM's flows for something
 * long gone, or bring back someone who asked to be forgotten meanwhile.
 */
export const OUTBOX_MAX_AGE_DAYS = 3;
/** After this many attempts an event is marked failed (kept, never retried). */
export const MAX_OUTBOX_ATTEMPTS = 20;
/** Wait before the k-th outbox retry: 1 min · 2^(k-1), at most 1 h. */
export function outboxDelayMs(attempts: number): number {
  return Math.min(60 * 60 * 1000, 60 * 1000 * 2 ** Math.max(0, attempts - 1));
}
