/**
 * The D1 side of the runner (M3): the audit (`sb_action_invocations`), the two-step confirmations
 * (`sb_action_confirmations`) and the idempotency keys (`sb_action_idempotency`). Each table is
 * created on first use (`CREATE TABLE IF NOT EXISTS`, as owner-access does): no migration for the
 * app to list. `pruneActionTables` is for the app's daily cron.
 *
 *   const stores = d1ActionStores(db);
 *   createActionRunner({ actions, ...stores });
 *   ctx.waitUntil(pruneActionTables(db, { now: app.clock.now() }));
 */
import { dbTokens, type Database } from '@solobrand/db';
import type { ActionAuditEntry, ActionResult, AuditSink, ConfirmationBinding, ConfirmationStore, IdempotencyStore } from './contracts.js';
import { pruneCreditSpend } from './credits.js';
import { prunePublicCredits } from './public-credits.js';
import { sha256Hex } from './redact.js';

export const ACTION_INVOCATIONS_TABLE = 'sb_action_invocations';
export const ACTION_CONFIRMATIONS_TABLE = 'sb_action_confirmations';
export const ACTION_IDEMPOTENCY_TABLE = 'sb_action_idempotency';

/** What an audit row keeps of input, output or previous, at most (D1 rows are small; the rest is marked). */
export const AUDIT_FIELD_MAX = 16_384;
/** How long the audit is kept by default (design §3.3: 90 days). */
export const AUDIT_KEEP_DAYS = 90;
/** How long a stored answer replays a repeated key. */
export const IDEMPOTENCY_KEEP_HOURS = 24;
/** A reservation whose run never finished (the Worker died) frees itself after this. */
export const IDEMPOTENCY_PENDING_SECONDS = 300;

const DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS ${ACTION_INVOCATIONS_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    principal TEXT NOT NULL,
    surface TEXT NOT NULL,
    via TEXT NOT NULL,
    input TEXT NOT NULL,
    output TEXT NOT NULL,
    previous TEXT NOT NULL,
    status INTEGER NOT NULL,
    code TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ${ACTION_INVOCATIONS_TABLE}_at ON ${ACTION_INVOCATIONS_TABLE} (at)`,
  `CREATE INDEX IF NOT EXISTS ${ACTION_INVOCATIONS_TABLE}_action ON ${ACTION_INVOCATIONS_TABLE} (action, at)`,
  // Only the SHA-256 of a confirmation id is stored: a read of the table does not confirm anything.
  `CREATE TABLE IF NOT EXISTS ${ACTION_CONFIRMATIONS_TABLE} (
    id_hash TEXT PRIMARY KEY NOT NULL,
    action TEXT NOT NULL,
    principal TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS ${ACTION_IDEMPOTENCY_TABLE} (
    action TEXT NOT NULL,
    principal TEXT NOT NULL,
    key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    result TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (action, principal, key)
  )`,
];

const ready = new WeakSet<object>();

/** Creates the tables once per database object (per isolate). */
export async function ensureActionTables(db: Database): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of DDL) await db.execute(sql);
  ready.add(db);
}

/** JSON of a kept value, cut to a marker when it is too big. */
function kept(value: unknown): string {
  const json = JSON.stringify(value ?? null) ?? 'null';
  return json.length <= AUDIT_FIELD_MAX ? json : JSON.stringify({ truncated: true, bytes: json.length });
}

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return `cf_${btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

export function d1AuditSink(db: Database): AuditSink {
  return {
    async record(entry: ActionAuditEntry) {
      await ensureActionTables(db);
      await db.execute(
        `INSERT INTO ${ACTION_INVOCATIONS_TABLE} (action, principal, surface, via, input, output, previous, status, code, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [entry.action, entry.principal, entry.surface, JSON.stringify(entry.via), kept(entry.input), kept(entry.output), kept(entry.previous), entry.status, entry.code, entry.at.getTime()],
      );
    },
  };
}

export function d1ConfirmationStore(db: Database): ConfirmationStore {
  return {
    async issue(binding: ConfirmationBinding, expiresAt: Date) {
      await ensureActionTables(db);
      const id = randomId();
      await db.execute(`INSERT INTO ${ACTION_CONFIRMATIONS_TABLE} (id_hash, action, principal, fingerprint, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)`, [
        await sha256Hex(id),
        binding.action,
        binding.principal,
        binding.fingerprint,
        expiresAt.getTime(),
      ]);
      return id;
    },

    async consume(id: string, binding: ConfirmationBinding, now: Date) {
      if (typeof id !== 'string' || !/^cf_[A-Za-z0-9_-]{43}$/.test(id)) return false;
      await ensureActionTables(db);
      const hash = await sha256Hex(id);
      const row = await db.first<{ action: string; principal: string; fingerprint: string; expires_at: number }>(
        `SELECT action, principal, fingerprint, expires_at FROM ${ACTION_CONFIRMATIONS_TABLE} WHERE id_hash = ?`,
        [hash],
      );
      if (row === null) return false;
      // The claim is the UPDATE: of two concurrent calls with the same id, only one changes the row.
      // It is spent whatever follows (a mismatch is someone trying it on).
      const claimed = await db.execute(`UPDATE ${ACTION_CONFIRMATIONS_TABLE} SET used_at = ? WHERE id_hash = ? AND used_at IS NULL`, [now.getTime(), hash]);
      if (claimed.changes !== 1) return false;
      return row.action === binding.action && row.principal === binding.principal && row.fingerprint === binding.fingerprint && Number(row.expires_at) > now.getTime();
    },
  };
}

export function d1IdempotencyStore(db: Database, options: { readonly keepHours?: number; readonly pendingSeconds?: number; readonly now?: () => Date } = {}): IdempotencyStore {
  const keepMs = (options.keepHours ?? IDEMPOTENCY_KEEP_HOURS) * 3_600_000;
  const pendingMs = (options.pendingSeconds ?? IDEMPOTENCY_PENDING_SECONDS) * 1000;
  const where = `action = ? AND principal = ? AND key = ?`;
  /** A row that no longer counts: an answer past its window, or a reservation nobody finished. */
  const staleSql = `(result IS NOT NULL AND created_at <= ?) OR (result IS NULL AND created_at <= ?)`;
  const clear = (action: string, principal: string, key: string, now: number) =>
    db.execute(`DELETE FROM ${ACTION_IDEMPOTENCY_TABLE} WHERE ${where} AND (${staleSql})`, [action, principal, key, now - keepMs, now - pendingMs]);

  return {
    async get(action, principal, key) {
      await ensureActionTables(db);
      const row = await db.first<{ fingerprint: string; result: string | null; created_at: number }>(
        `SELECT fingerprint, result, created_at FROM ${ACTION_IDEMPOTENCY_TABLE} WHERE ${where}`,
        [action, principal, key],
      );
      const now = (options.now ? options.now() : new Date()).getTime();
      if (row === null) return null;
      const age = now - Number(row.created_at);
      if (row.result === null) return age < pendingMs ? { fingerprint: row.fingerprint, result: null } : null;
      if (age >= keepMs) return null;
      return { fingerprint: row.fingerprint, result: JSON.parse(row.result) as ActionResult };
    },

    async reserve(action, principal, key, fingerprint, now) {
      await ensureActionTables(db);
      await clear(action, principal, key, now.getTime());
      // Put-if-absent: of simultaneous callers exactly one inserts the row.
      const inserted = await db.execute(
        `INSERT INTO ${ACTION_IDEMPOTENCY_TABLE} (action, principal, key, fingerprint, result, created_at) VALUES (?, ?, ?, ?, NULL, ?) ON CONFLICT (action, principal, key) DO NOTHING`,
        [action, principal, key, fingerprint, now.getTime()],
      );
      return inserted.changes === 1;
    },

    async put(action, principal, key, entry, now) {
      await ensureActionTables(db);
      const result = JSON.stringify(entry.result);
      // Fills our own reservation; without one (a store used without reserve), a put-if-absent.
      const filled = await db.execute(`UPDATE ${ACTION_IDEMPOTENCY_TABLE} SET result = ?, created_at = ? WHERE ${where} AND result IS NULL AND fingerprint = ?`, [
        result,
        now.getTime(),
        action,
        principal,
        key,
        entry.fingerprint,
      ]);
      if (filled.changes === 1) return;
      await clear(action, principal, key, now.getTime());
      await db.execute(
        `INSERT INTO ${ACTION_IDEMPOTENCY_TABLE} (action, principal, key, fingerprint, result, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (action, principal, key) DO NOTHING`,
        [action, principal, key, entry.fingerprint, result, now.getTime()],
      );
    },

    async release(action, principal, key) {
      await ensureActionTables(db);
      await db.execute(`DELETE FROM ${ACTION_IDEMPOTENCY_TABLE} WHERE ${where} AND result IS NULL`, [action, principal, key]);
    },
  };
}

/** The three stores over one database, ready to spread into `createActionRunner`. */
export function d1ActionStores(db: Database, options: { readonly now?: () => Date } = {}): { audit: AuditSink; confirmations: ConfirmationStore; idempotency: IdempotencyStore } {
  return { audit: d1AuditSink(db), confirmations: d1ConfirmationStore(db), idempotency: d1IdempotencyStore(db, options) };
}

export interface PruneActionsResult {
  readonly invocations: number;
  readonly confirmations: number;
  readonly idempotency: number;
  readonly creditSpend: number;
  /** Expired answers and old days of the public actions that spend credits. */
  readonly publicCredits: number;
}

/** The daily purge: audit and credit spend older than `keepDays` (90), spent or expired confirmations, stale keys. */
export async function pruneActionTables(db: Database, options: { readonly now: Date; readonly keepDays?: number; readonly idempotencyHours?: number }): Promise<PruneActionsResult> {
  await ensureActionTables(db);
  const now = options.now.getTime();
  const keepDays = options.keepDays ?? AUDIT_KEEP_DAYS;
  if (!Number.isFinite(keepDays) || keepDays < 1) throw new Error('@solobrand/actions: keepDays must be at least 1');
  const invocations = await db.execute(`DELETE FROM ${ACTION_INVOCATIONS_TABLE} WHERE at < ?`, [now - keepDays * 86_400_000]);
  const confirmations = await db.execute(`DELETE FROM ${ACTION_CONFIRMATIONS_TABLE} WHERE expires_at < ? OR used_at IS NOT NULL`, [now]);
  const idempotency = await db.execute(`DELETE FROM ${ACTION_IDEMPOTENCY_TABLE} WHERE created_at <= ? OR (result IS NULL AND created_at <= ?)`, [
    now - (options.idempotencyHours ?? IDEMPOTENCY_KEEP_HOURS) * 3_600_000,
    now - IDEMPOTENCY_PENDING_SECONDS * 1000,
  ]);
  const creditSpend = await pruneCreditSpend(db, { now: options.now, keepDays });
  const publicCredits = await prunePublicCredits(db, { now: options.now, keepDays });
  return { invocations: invocations.changes, confirmations: confirmations.changes, idempotency: idempotency.changes, creditSpend, publicCredits };
}

/** The daily purge of an app (its cron): boots it, then prunes the action tables with its clock. */
export async function pruneActions(app: { boot(): Promise<void> | void; make<T>(token: import('@solobrand/core').Token<T>): T; readonly clock: { now(): Date } }, options: { readonly keepDays?: number } = {}): Promise<PruneActionsResult> {
  await app.boot();
  return pruneActionTables(app.make(dbTokens.database), { now: app.clock.now(), ...(options.keepDays !== undefined ? { keepDays: options.keepDays } : {}) });
}
