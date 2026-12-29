/**
 * The D1 side of the runner (M3): the audit (`sb_action_invocations`), the two-step confirmations
 * (`sb_action_confirmations`), what waits for a person's approval (`sb_action_approvals`) and the idempotency keys (`sb_action_idempotency`). Each table is
 * created on first use (`CREATE TABLE IF NOT EXISTS`, as owner-access does): no migration for the
 * app to list. `pruneActionTables` is for the app's daily cron.
 *
 *   const stores = d1ActionStores(db);
 *   createActionRunner({ actions, ...stores });
 *   ctx.waitUntil(pruneActionTables(db, { now: app.clock.now() }));
 */
import { dbTokens, type Database, type Row } from '@solobrand/db';
import type { ActionAuditEntry, ActionResult, ApprovalBinding, ApprovalReason, ApprovalRequest, ApprovalStore, AuditSink, PendingApproval, ConfirmationBinding, ConfirmationStore, IdempotencyStore } from './contracts.js';
import { pruneCreditSpend } from './credits.js';
import { prunePublicCredits } from './public-credits.js';
import { canonicalJson, sha256Hex } from './redact.js';

export const ACTION_INVOCATIONS_TABLE = 'sb_action_invocations';
export const ACTION_CONFIRMATIONS_TABLE = 'sb_action_confirmations';
export const ACTION_APPROVALS_TABLE = 'sb_action_approvals';
export const ACTION_IDEMPOTENCY_TABLE = 'sb_action_idempotency';

/** What an audit row keeps of input, output or previous, at most (D1 rows are small; the rest is marked). */
export const AUDIT_FIELD_MAX = 16_384;
/** How long the audit is kept by default (design §3.3: 90 days). */
export const AUDIT_KEEP_DAYS = 90;
/** How long a stored answer replays a repeated key. */
export const IDEMPOTENCY_KEEP_HOURS = 24;
/** A reservation whose run never finished (the Worker died) frees itself after this. */
export const IDEMPOTENCY_PENDING_SECONDS = 300;
/** How long what a key asked for waits for the person. */
export const APPROVAL_PENDING_HOURS = 72;
/** How long a person's yes is worth, for one run. */
export const APPROVAL_YES_MINUTES = 15;
/** What one key may leave waiting at once. */
export const APPROVALS_PER_KEY = 20;
/** What a person can be asked to read, in characters of JSON: past it nothing is asked (never a cut version). */
const APPROVAL_MAX = 100_000;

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
  // Its id is no secret: it approves nothing by itself, it only says which request.
  `CREATE TABLE IF NOT EXISTS ${ACTION_APPROVALS_TABLE} (
    id TEXT PRIMARY KEY NOT NULL,
    action TEXT NOT NULL,
    principal TEXT NOT NULL,
    key TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    reason TEXT NOT NULL,
    record TEXT,
    input TEXT NOT NULL,
    preview TEXT NOT NULL,
    state TEXT NOT NULL,
    asked_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ${ACTION_APPROVALS_TABLE}_principal ON ${ACTION_APPROVALS_TABLE} (principal, state, expires_at)`,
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

function randomId(prefix = 'cf'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return `${prefix}_${btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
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

interface ApprovalRow extends Row {
  id: string;
  action: string;
  principal: string;
  key: string;
  fingerprint: string;
  reason: string;
  record: string | null;
  input: string;
  preview: string;
  asked_at: number;
  expires_at: number;
}

/** What keys asked for and a person decides (`pending` → `approved` | `declined`; `approved` → `used`). */
export function d1ApprovalStore(db: Database): ApprovalStore {
  const T = ACTION_APPROVALS_TABLE;
  const bound = 'action = ? AND principal = ? AND key = ? AND fingerprint = ?';
  const values = (b: ApprovalBinding): string[] => [b.action, b.principal, b.key, b.fingerprint];
  const read = (r: ApprovalRow): PendingApproval => ({
    id: r.id,
    action: r.action,
    principal: r.principal,
    key: r.key,
    fingerprint: r.fingerprint,
    reason: r.reason as ApprovalReason,
    record: r.record,
    input: JSON.parse(r.input) as unknown,
    preview: JSON.parse(r.preview) as unknown,
    askedAt: new Date(Number(r.asked_at)),
    expiresAt: new Date(Number(r.expires_at)),
  });

  return {
    async ask(request: ApprovalRequest, now) {
      const input = canonicalJson(request.input);
      const preview = canonicalJson(request.preview);
      if (input.length + preview.length > APPROVAL_MAX) return 'too_large';
      await ensureActionTables(db);
      const at = now.getTime();
      const same = await db.first<{ id: string; state: string }>(`SELECT id, state FROM ${T} WHERE ${bound} AND state IN ('pending', 'approved') AND expires_at > ? ORDER BY asked_at DESC LIMIT 1`, [...values(request), at]);
      if (same !== null) return { id: same.id, state: same.state === 'approved' ? 'approved' : 'pending' };
      const id = randomId('ap');
      // Counted and written in one statement: calls at once do not pass the cap together.
      const asked = await db.execute(
        `INSERT INTO ${T} (id, action, principal, key, fingerprint, reason, record, input, preview, state, asked_at, expires_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ? WHERE (SELECT COUNT(*) FROM ${T} WHERE principal = ? AND key = ? AND state = 'pending' AND expires_at > ?) < ?`,
        [id, ...values(request), request.reason, request.record, input, preview, at, at + APPROVAL_PENDING_HOURS * 3_600_000, request.principal, request.key, at, APPROVALS_PER_KEY],
      );
      return asked.changes === 1 ? { id, state: 'pending' } : 'too_many';
    },

    async redeem(id, binding, now) {
      await ensureActionTables(db);
      const at = now.getTime();
      // The claim is the UPDATE: of two calls at once with one approval, one runs.
      const used = await db.execute(`UPDATE ${T} SET state = 'used' WHERE id = ? AND ${bound} AND state = 'approved' AND expires_at > ?`, [id, ...values(binding), at]);
      // Only the person of the request can have approved it (`decide`).
      if (used.changes === 1) return { state: 'approved', by: binding.principal };
      const row = await db.first<{ state: string }>(`SELECT state FROM ${T} WHERE id = ? AND ${bound} AND expires_at > ?`, [id, ...values(binding), at]);
      return { state: row?.state === 'pending' || row?.state === 'declined' ? row.state : 'invalid' };
    },

    async pending(principal, now) {
      await ensureActionTables(db);
      return (await db.select<ApprovalRow>(`SELECT * FROM ${T} WHERE principal = ? AND state = 'pending' AND expires_at > ? ORDER BY asked_at DESC LIMIT 100`, [principal, now.getTime()])).map(read);
    },

    async find(id, principal, now) {
      await ensureActionTables(db);
      const row = await db.first<ApprovalRow>(`SELECT * FROM ${T} WHERE id = ? AND principal = ? AND state = 'pending' AND expires_at > ?`, [id, principal, now.getTime()]);
      return row === null ? null : read(row);
    },

    async decide(id, principal, approve, now) {
      await ensureActionTables(db);
      const at = now.getTime();
      const decided = await db.execute(`UPDATE ${T} SET state = ?, expires_at = ? WHERE id = ? AND principal = ? AND state = 'pending' AND expires_at > ?`, [
        approve ? 'approved' : 'declined',
        // A no is remembered for as long as the request would have waited, so that the key hears it.
        at + (approve ? APPROVAL_YES_MINUTES * 60_000 : APPROVAL_PENDING_HOURS * 3_600_000),
        id,
        principal,
        at,
      ]);
      return decided.changes === 1;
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

/** The four stores over one database, ready to spread into `createActionRunner`. */
export function d1ActionStores(db: Database, options: { readonly now?: () => Date } = {}): { audit: AuditSink; confirmations: ConfirmationStore; approvals: ApprovalStore; idempotency: IdempotencyStore } {
  return { audit: d1AuditSink(db), confirmations: d1ConfirmationStore(db), approvals: d1ApprovalStore(db), idempotency: d1IdempotencyStore(db, options) };
}

export interface PruneActionsResult {
  readonly invocations: number;
  readonly confirmations: number;
  readonly approvals: number;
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
  const approvals = await db.execute(`DELETE FROM ${ACTION_APPROVALS_TABLE} WHERE expires_at < ? OR state = 'used'`, [now]);
  const idempotency = await db.execute(`DELETE FROM ${ACTION_IDEMPOTENCY_TABLE} WHERE created_at <= ? OR (result IS NULL AND created_at <= ?)`, [
    now - (options.idempotencyHours ?? IDEMPOTENCY_KEEP_HOURS) * 3_600_000,
    now - IDEMPOTENCY_PENDING_SECONDS * 1000,
  ]);
  const creditSpend = await pruneCreditSpend(db, { now: options.now, keepDays });
  const publicCredits = await prunePublicCredits(db, { now: options.now, keepDays });
  return { invocations: invocations.changes, confirmations: confirmations.changes, approvals: approvals.changes, idempotency: idempotency.changes, creditSpend, publicCredits };
}

/** The daily purge of an app (its cron): boots it, then prunes the action tables with its clock. */
export async function pruneActions(app: { boot(): Promise<void> | void; make<T>(token: import('@solobrand/core').Token<T>): T; readonly clock: { now(): Date } }, options: { readonly keepDays?: number } = {}): Promise<PruneActionsResult> {
  await app.boot();
  return pruneActionTables(app.make(dbTokens.database), { now: app.clock.now(), ...(options.keepDays !== undefined ? { keepDays: options.keepDays } : {}) });
}
