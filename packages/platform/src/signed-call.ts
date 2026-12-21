/**
 * What every signed door of an app shares (owner-access@1, actions@1): the one-use ledger of call
 * ids. In the main entry on purpose: it needs only a `Database` (a type), nothing at runtime.
 */
import type { Database } from '@solobrand/db';
import { SIGNATURE_TOLERANCE_SECONDS } from './signature.js';

/** The owner-access@1 key. Another door's key must never equal it (one leaked key, one door). */
export const OWNER_ACCESS_KEY_ENV = 'SOLOBRAND_OWNER_ACCESS_KEY';

/** A signature dated `t` passes from t - tolerance to t + tolerance: an id is kept twice that. */
const CALLS_KEEP_SECONDS = 2 * SIGNATURE_TOLERANCE_SECONDS;
const callsReady = new WeakMap<object, Set<string>>();
const CALLS_TABLE_NAME = /^sb_[a-z][a-z0-9_]{0,48}$/;

/**
 * The one-use ledger of a signed door (owner-access@1, actions@1): true the first time this `id` is
 * seen within the signature's window, false for a replay. One `INSERT … ON CONFLICT DO NOTHING`
 * decides, so two simultaneous deliveries of one call cannot both pass. The table (`sb_…`) is the
 * door's own and is created on first use.
 */
export async function claimSignedCall(db: Database, table: string, id: string, now: number): Promise<boolean> {
  if (!CALLS_TABLE_NAME.test(table)) throw new Error(`@solobrand/platform: "${table}" is not a ledger table name (sb_…)`);
  let ready = callsReady.get(db);
  if (ready === undefined) {
    ready = new Set();
    callsReady.set(db, ready);
  }
  if (!ready.has(table)) {
    await db.execute(`CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY NOT NULL, seen_at INTEGER NOT NULL)`);
    ready.add(table);
  }
  await db.execute(`DELETE FROM ${table} WHERE seen_at < ?`, [now - CALLS_KEEP_SECONDS]);
  const inserted = await db.execute(`INSERT INTO ${table} (id, seen_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING`, [id, now]);
  return inserted.changes === 1;
}

