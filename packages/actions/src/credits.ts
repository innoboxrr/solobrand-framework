/**
 * Credits (M4, design §6): «if something costs us, it is charged in credits». What an app's END
 * USERS spend (through the app's MCP, its assistant or its flows) is paid by the app's owner, with
 * a cap per principal and per day — and an action that spends credits does not run there until its
 * cap is set (`credit_cap_missing`, and `tools/list` does not show it). Door A (`solobrand`, M10)
 * too: per person of the workspace (the actor is part of the principal).
 *
 *   sb_action_credit_caps   action ('*' = every action that spends) → daily cap per principal, credits per call
 *   sb_action_credit_spend  principal + UTC day → credits held today
 *
 * The hold is ONE conditional UPDATE (`spent + n <= cap`): two simultaneous calls cannot both pass
 * the cap (SB·6). The owner sets caps from SoloBrand's console (P4) through `setCreditCap`.
 *
 * - ONE counter per principal and day, shared by every action: an action's own cap means «this
 *   action runs only while the principal's total today stays within it», never a separate budget.
 * - Guests never spend (they share one principal: one would spend everyone's cap).
 * - The hold is the owner's per-call estimate: SoloBrand, which measures the real charge, must
 *   refuse a call that would cost more than it (P4), or the cap would bound nothing.
 */
import type { Database } from '@solobrand/db';
import type { ActionCall, ActionDeclaration, CreditGate, CreditHold, CreditVerdict } from './contracts.js';
import { ACTION_ID } from './declaration.js';
import { principalKey } from './runner.js';

export const ACTION_CREDIT_CAPS_TABLE = 'sb_action_credit_caps';
export const ACTION_CREDIT_SPEND_TABLE = 'sb_action_credit_spend';
/** The row that applies to every action without its own: `setCreditCap(db, ALL_ACTIONS, …)`. */
export const ALL_ACTIONS = '*';
/** No cap may be larger (a typo of zeros would be no cap at all). */
export const CREDIT_CAP_MAX = 1_000_000;

const DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS ${ACTION_CREDIT_CAPS_TABLE} (
    action TEXT PRIMARY KEY NOT NULL,
    daily INTEGER NOT NULL,
    per_call INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS ${ACTION_CREDIT_SPEND_TABLE} (
    principal TEXT NOT NULL,
    day TEXT NOT NULL,
    spent INTEGER NOT NULL,
    PRIMARY KEY (principal, day)
  )`,
];

const ready = new WeakSet<object>();

export async function ensureCreditTables(db: Database): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of DDL) await db.execute(sql);
  ready.add(db);
}

export interface CreditCap {
  /** Credits one principal may spend per UTC day. */
  readonly daily: number;
  /** Credits held for each call (what one call is expected to cost). */
  readonly perCall: number;
}

const isCount = (n: unknown, max: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 1 && n <= max;

/** Sets (or, with null, removes) the cap of one action or of every action (`'*'`). Throws on a bad value. */
export async function setCreditCap(db: Database, action: string, cap: CreditCap | null, now: Date = new Date()): Promise<void> {
  if (action !== ALL_ACTIONS && !ACTION_ID.test(action)) throw new Error(`@solobrand/actions: "${action}" is not an action id or "*"`);
  await ensureCreditTables(db);
  if (cap === null) {
    await db.execute(`DELETE FROM ${ACTION_CREDIT_CAPS_TABLE} WHERE action = ?`, [action]);
    return;
  }
  if (!isCount(cap.daily, CREDIT_CAP_MAX) || !isCount(cap.perCall, CREDIT_CAP_MAX) || cap.perCall > cap.daily) {
    throw new Error('@solobrand/actions: a credit cap is whole credits, 1 ≤ perCall ≤ daily ≤ 1 000 000');
  }
  await db.execute(
    `INSERT INTO ${ACTION_CREDIT_CAPS_TABLE} (action, daily, per_call, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (action) DO UPDATE SET daily = excluded.daily, per_call = excluded.per_call, updated_at = excluded.updated_at`,
    [action, cap.daily, cap.perCall, now.getTime()],
  );
}

/** Every cap set, by action (`'*'` included). */
export async function creditCaps(db: Database): Promise<Record<string, CreditCap>> {
  await ensureCreditTables(db);
  const rows = await db.select<{ action: string; daily: number; per_call: number }>(`SELECT action, daily, per_call FROM ${ACTION_CREDIT_CAPS_TABLE} ORDER BY action`);
  const out: Record<string, CreditCap> = {};
  for (const r of rows) Object.defineProperty(out, r.action, { value: { daily: Number(r.daily), perCall: Number(r.per_call) }, enumerable: true });
  return out;
}

/** The cap that applies: the action's own, else `'*'`, else none. */
async function capOf(db: Database, action: string): Promise<CreditCap | null> {
  await ensureCreditTables(db);
  const row = await db.first<{ daily: number; per_call: number }>(
    `SELECT daily, per_call FROM ${ACTION_CREDIT_CAPS_TABLE} WHERE action IN (?, ?) ORDER BY CASE action WHEN ? THEN 0 ELSE 1 END LIMIT 1`,
    [action, ALL_ACTIONS, action],
  );
  return row === null ? null : { daily: Number(row.daily), perCall: Number(row.per_call) };
}

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

/** What a principal has held today (for the owner's console and the tests). */
export async function creditsSpentToday(db: Database, principal: string, now: Date): Promise<number> {
  await ensureCreditTables(db);
  const row = await db.first<{ spent: number }>(`SELECT spent FROM ${ACTION_CREDIT_SPEND_TABLE} WHERE principal = ? AND day = ?`, [principal, utcDay(now)]);
  return row === null ? 0 : Number(row.spent);
}

export function d1CreditGate(db: Database, options: { readonly now?: () => Date } = {}): CreditGate {
  const now = (): Date => (options.now ? options.now() : new Date());
  return {
    async configured(action: ActionDeclaration) {
      return (await capOf(db, action.id)) !== null;
    },

    async hold(call: ActionCall<unknown>): Promise<CreditVerdict> {
      const cap = await capOf(db, call.action.id);
      if (cap === null) return { ok: false, code: 'credit_cap_missing' };
      const principal = principalKey(call.principal);
      const day = utcDay(now());
      await db.execute(`INSERT INTO ${ACTION_CREDIT_SPEND_TABLE} (principal, day, spent) VALUES (?, ?, 0) ON CONFLICT (principal, day) DO NOTHING`, [principal, day]);
      // One statement decides: the hold fits under the cap, or nothing changes.
      const taken = await db.execute(`UPDATE ${ACTION_CREDIT_SPEND_TABLE} SET spent = spent + ? WHERE principal = ? AND day = ? AND spent + ? <= ?`, [cap.perCall, principal, day, cap.perCall, cap.daily]);
      if (taken.changes !== 1) return { ok: false, code: 'credit_cap_reached' };
      return { ok: true, held: { amount: cap.perCall, day } };
    },

    async release(call: ActionCall<unknown>, held: CreditHold) {
      await ensureCreditTables(db);
      await db.execute(`UPDATE ${ACTION_CREDIT_SPEND_TABLE} SET spent = MAX(0, spent - ?) WHERE principal = ? AND day = ?`, [held.amount, principalKey(call.principal), held.day]);
    },
  };
}

/** Spend rows older than `keepDays` (default 90), for the daily cron. */
export async function pruneCreditSpend(db: Database, options: { readonly now: Date; readonly keepDays?: number }): Promise<number> {
  await ensureCreditTables(db);
  const cutoff = utcDay(new Date(options.now.getTime() - (options.keepDays ?? 90) * 86_400_000));
  return (await db.execute(`DELETE FROM ${ACTION_CREDIT_SPEND_TABLE} WHERE day < ?`, [cutoff])).changes;
}
