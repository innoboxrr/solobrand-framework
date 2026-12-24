/**
 * A public action that spends credits (P24-331): the one exception to «a guest never spends», declared
 * in a plugin's `plugin.json` and enforced here, never by the action's own code.
 *
 *   "public_credits": { "daily": 1000, "per_run": 10 }
 *
 * The action splits in two: `paid()` asks SoloBrand, `handle()` answers the visitor and always runs.
 * `paid()` runs only when all of this holds; otherwise `handle()` runs with no answer (`call.paid.data`
 * is null) and the screen goes on without AI — reaching the cap is never an error for the visitor:
 *
 *  1. the owner turned it on (it is born off), accepting a daily maximum. What they accepted is what is
 *     kept: an update that declares more does not raise it;
 *  2. the same question was not answered in the last 24 h (then that answer is reused, uncharged);
 *  3. `per_run` credits fit, in ONE conditional UPDATE, under the lower of the accepted and the declared
 *     cap of the action AND under PUBLIC_DAILY_MAX, which every public action of the app shares. A database
 *     that cannot count holds nothing, so nothing runs.
 *
 * Outside `paid()` the request's SoloBrand client refuses to spend, and inside it makes one call, to a
 * declared service. After it the hold becomes what SoloBrand says it charged (all of it when unknown).
 *
 *   sb_public_credit_switches  action → on, accepted daily maximum
 *   sb_public_credit_days      day + action → credits, refusals, when the owner was told
 *   sb_public_credit_answers   action + SHA-256 of the question → the answer (never the question)
 *
 * This is the app's side: code that calls SoloBrand with its own `fetch` is not seen here. What stops that is
 * SoloBrand: its cap per app and MONTH over every service (2,000 credits unless changed there), its switches
 * and the balance. It has no cap per app and day.
 */
import { AppError, err, type Container } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import { platformToken, type PlatformClient } from '@solobrand/platform';
import type { ActionCall, ActionDeclaration, ActionInput, PaidAnswer, PublicCreditGate } from './contracts.js';
import { PUBLIC_DAILY_MAX } from './declaration.js';
import { canonicalJson, sha256Hex } from './redact.js';

export const PUBLIC_CREDIT_SWITCHES_TABLE = 'sb_public_credit_switches';
export const PUBLIC_CREDIT_DAYS_TABLE = 'sb_public_credit_days';
export const PUBLIC_CREDIT_ANSWERS_TABLE = 'sb_public_credit_answers';
/** How long a repeated question is answered from memory. */
export const PUBLIC_ANSWER_HOURS = 24;
/** Emitted on `app.events` once per action and UTC day, at the first run its cap refuses. */
export const PUBLIC_CREDITS_REACHED = 'actions.public_credits_reached';

/** What a credit is worth in US dollars, to show the owner money and not only credits: SoloBrand's nominal price (its packs cost less). */
export const CREDIT_USD = 0.1;
const DAYS_OF_A_MONTH = 31;

/** The largest input one paid call may send, in characters: its size is most of what it costs. */
const SERVICE_INPUT_MAX = 64 * 1024;
const ANSWER_MAX = 16 * 1024;
const PAUSE_MS = 5 * 60_000;

/** Exported for `continuePublicCredits` of @solobrand/plugins: a migration may run before any request. */
export const PUBLIC_CREDIT_SWITCHES_DDL = `CREATE TABLE IF NOT EXISTS ${PUBLIC_CREDIT_SWITCHES_TABLE} (
    action TEXT PRIMARY KEY NOT NULL,
    active INTEGER NOT NULL,
    daily INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`;

const DDL: readonly string[] = [
  PUBLIC_CREDIT_SWITCHES_DDL,
  `CREATE TABLE IF NOT EXISTS ${PUBLIC_CREDIT_DAYS_TABLE} (
    day TEXT NOT NULL,
    action TEXT NOT NULL,
    spent INTEGER NOT NULL,
    refused INTEGER NOT NULL DEFAULT 0,
    reached_at INTEGER,
    PRIMARY KEY (day, action)
  )`,
  `CREATE TABLE IF NOT EXISTS ${PUBLIC_CREDIT_ANSWERS_TABLE} (
    action TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY (action, question)
  )`,
];

const ready = new WeakSet<object>();

async function ensurePublicCreditTables(db: Database): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of DDL) await db.execute(sql);
  ready.add(db);
}

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);

// ── The owner's switch ───────────────────────────────────────────────────

export interface PublicCreditsCost {
  readonly currency: 'USD';
  /** One credit in `currency`, for a screen where the owner types a lower maximum. */
  readonly perCredit: number;
  readonly day: { readonly credits: number; readonly money: number };
  /** 31 days, each at its maximum. */
  readonly month: { readonly credits: number; readonly money: number };
}

export interface PublicCreditsState {
  readonly action: string;
  readonly label: ActionDeclaration['label'];
  readonly services: readonly string[];
  readonly active: boolean;
  /** The most this action may spend per UTC day if it is on: what a screen shows before turning it on. */
  readonly daily: number;
  readonly perRun: number;
  /** What the plugin declares, never above PUBLIC_DAILY_MAX: the owner may accept less, not more. */
  readonly dailyMax: number;
  /** `daily` as the most it may cost, in credits and in money: a screen shows it before turning it on. */
  readonly cost: PublicCreditsCost;
  readonly spentToday: number;
  /** Runs that went on without AI today because the cap was reached. */
  readonly refusedToday: number;
  /** When today's cap was reached, or null. */
  readonly reachedAt: string | null;
}

const costOf = (daily: number): PublicCreditsCost => {
  const spend = (credits: number): PublicCreditsCost['day'] => ({ credits, money: Math.round(credits * CREDIT_USD * 100) / 100 });
  return { currency: 'USD', perCredit: CREDIT_USD, day: spend(daily), month: spend(daily * DAYS_OF_A_MONTH) };
};

type Declared = ActionDeclaration & { readonly public_credits: NonNullable<ActionDeclaration['public_credits']> };
export const spendsInPublic = (d: ActionDeclaration): d is Declared => d.public_credits !== null;
const dailyMaxOf = (d: Declared): number => Math.min(d.public_credits.daily, PUBLIC_DAILY_MAX);

/** The public actions that spend credits, each with its switch and what it spent today. */
export async function publicCredits(db: Database, declarations: readonly ActionDeclaration[], now: Date): Promise<PublicCreditsState[]> {
  await ensurePublicCreditTables(db);
  const out: PublicCreditsState[] = [];
  for (const d of declarations.filter(spendsInPublic)) {
    const row = await db.first<{ active: number; daily: number }>(`SELECT active, daily FROM ${PUBLIC_CREDIT_SWITCHES_TABLE} WHERE action = ?`, [d.id]);
    const today = await db.first<{ spent: number; refused: number; reached_at: number | null }>(`SELECT spent, refused, reached_at FROM ${PUBLIC_CREDIT_DAYS_TABLE} WHERE day = ? AND action = ?`, [utcDay(now), d.id]);
    const dailyMax = dailyMaxOf(d);
    const daily = row === null ? dailyMax : Math.min(Number(row.daily), dailyMax);
    out.push({
      action: d.id,
      label: d.label,
      services: d.services,
      active: row !== null && Number(row.active) === 1,
      daily,
      perRun: d.public_credits.per_run,
      dailyMax,
      cost: costOf(daily),
      spentToday: Number(today?.spent ?? 0),
      refusedToday: Number(today?.refused ?? 0),
      reachedAt: today?.reached_at == null ? null : new Date(Number(today.reached_at)).toISOString(),
    });
  }
  return out;
}

/**
 * Turns one on, accepting `daily` credits per UTC day, or off. The number is always the caller's: a
 * screen sends the one the owner read, so a declaration that changed meanwhile is never accepted unseen.
 */
export async function setPublicCredits(db: Database, declaration: ActionDeclaration, input: { readonly active: boolean; readonly daily?: unknown }, now: Date): Promise<void> {
  if (!spendsInPublic(declaration)) throw new AppError('not_found');
  await ensurePublicCreditTables(db);
  if (!input.active) {
    await db.execute(`UPDATE ${PUBLIC_CREDIT_SWITCHES_TABLE} SET active = 0, updated_at = ? WHERE action = ?`, [now.getTime(), declaration.id]);
    return;
  }
  const { daily } = input;
  const min = declaration.public_credits.per_run;
  const max = dailyMaxOf(declaration);
  if (typeof daily !== 'number' || !Number.isSafeInteger(daily) || daily < min || daily > max) {
    throw new AppError('validation_failed', 'errors.validation_failed', { errors: { daily: [`plugins.errors.public_daily?min=${min}&max=${max}`] } });
  }
  await db.execute(
    `INSERT INTO ${PUBLIC_CREDIT_SWITCHES_TABLE} (action, active, daily, updated_at) VALUES (?, 1, ?, ?) ON CONFLICT (action) DO UPDATE SET active = 1, daily = excluded.daily, updated_at = excluded.updated_at`,
    [declaration.id, daily, now.getTime()],
  );
}

// ── The request's SoloBrand client ───────────────────────────────────────

/** Answers with which SoloBrand says it did not run the call, so it did not charge it. A timeout or a broken answer is not one. */
const NOT_RUN = new Set(['platform.no_credits', 'platform.rate_limited', 'platform.invalid_input', 'platform.forbidden', 'platform.unauthorized', 'platform.service_not_found', 'platform.env_missing', 'platform.env_invalid']);
/** Of those, the ones that depend on what was asked: the next question may well run. */
const ONLY_THIS_ONE = new Set(['platform.rate_limited', 'platform.invalid_input']);
/** `platform.unavailable` that was refused before running: the owner turned the service off, or their plan lacks it. */
const OFF_DETAILS = new Set(['disabled', 'packages_pending', 'not_in_packages']);

/** What one run's call did. `charged`: null, SoloBrand did not say. */
interface CallOutcome {
  readonly ok: boolean;
  readonly charged: number | null;
  /** Nothing will run for a while (no balance, turned off): not worth asking again right away. */
  readonly pause: boolean;
}

interface Window {
  readonly services: readonly string[];
  call: Promise<CallOutcome> | null;
}

/** Replaces the request's SoloBrand client: closed except during `paid()`, and then one call. */
class ServiceMeter {
  private window: Window | null = null;

  constructor(container: Container) {
    if (!container.has(platformToken)) return;
    let real: PlatformClient;
    try {
      real = container.make(platformToken);
    } catch {
      return; // an app not connected to SoloBrand: `make` fails the same way for the action's code
    }
    const refused = (service: string) => err(new AppError('forbidden', 'actions.error.public_service', { params: { service } }));
    const call: PlatformClient['services']['call'] = async (service, input, options) => {
      const window = this.window;
      if (window === null || window.call !== null || !window.services.includes(service)) return refused(service);
      if (JSON.stringify(input ?? {}).length > SERVICE_INPUT_MAX) return refused(service);
      // Reserved before the first await: of two simultaneous calls, one goes.
      const answer = real.services.call<never>(service, input, options);
      window.call = answer.then(
        (r): CallOutcome => {
          if (r.ok) {
            const credits = (r.value as { credits?: unknown } | null)?.credits;
            // An answer always counts for something, so that a day never has endless ones.
            return { ok: true, charged: typeof credits === 'number' && Number.isFinite(credits) && credits >= 0 ? Math.max(1, Math.ceil(credits)) : null, pause: false };
          }
          const key = r.error.messageKey;
          const off = key === 'platform.unavailable' && OFF_DETAILS.has(String(r.error.params?.['detail'] ?? ''));
          return { ok: false, charged: off || NOT_RUN.has(key) ? 0 : null, pause: off || (NOT_RUN.has(key) && !ONLY_THIS_ONE.has(key)) };
        },
        (): CallOutcome => ({ ok: false, charged: null, pause: false }),
      );
      return answer;
    };
    container.instance(platformToken, {
      ...real,
      services: { call, wait: async () => refused('operations.get') },
      mail: { send: async () => refused('mail.send') },
    });
  }

  open(services: readonly string[]): void {
    this.window = { services, call: null };
  }

  /** Closes it and waits for a call its code did not wait for. Null: it called nothing. */
  async close(): Promise<CallOutcome | null> {
    const window = this.window;
    this.window = null;
    return window?.call ?? null;
  }
}

const meters = new WeakMap<object, ServiceMeter>();

function meterOf(container: Container): ServiceMeter {
  let meter = meters.get(container);
  if (meter === undefined) meters.set(container, (meter = new ServiceMeter(container)));
  return meter;
}

// ── The gate ─────────────────────────────────────────────────────────────

/** One question, however it is spaced or capitalized. */
const sameQuestion = (value: unknown): unknown => (typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim() : value);

/** Paused actions, per database (so per app): SoloBrand said it runs nothing. In this isolate only. */
const paused = new WeakMap<object, Map<string, number>>();

export interface PublicCreditsReached {
  readonly action: string;
  readonly plugin: string | null;
  /** The UTC day, YYYY-MM-DD. */
  readonly day: string;
  /** The credits per day that were reached. */
  readonly cap: number;
  /** `action`: its own cap. `app`: PUBLIC_DAILY_MAX, which every public action shares. */
  readonly by: 'action' | 'app';
}

export interface PublicCreditGateOptions {
  readonly now?: () => Date;
  /** The first refusal of the day: tell the owner. */
  readonly reached?: (event: PublicCreditsReached) => void;
  readonly onError?: (error: unknown, action: string) => void;
}

export function d1PublicCreditGate(db: Database, options: PublicCreditGateOptions = {}): PublicCreditGate<{ readonly container: Container }> {
  const now = (): Date => (options.now ? options.now() : new Date());
  const none = (status: PaidAnswer['status']): PaidAnswer => ({ status, data: null });

  /** Takes one run's credits from today, or counts the refusal (and says so, the first time that day). */
  async function hold(d: Declared, accepted: number, at: Date): Promise<boolean> {
    const day = utcDay(at);
    const credits = d.public_credits.per_run;
    const cap = Math.min(accepted, dailyMaxOf(d));
    await db.execute(`INSERT INTO ${PUBLIC_CREDIT_DAYS_TABLE} (day, action, spent) VALUES (?, ?, 0) ON CONFLICT (day, action) DO NOTHING`, [day, d.id]);
    // One statement decides: it is still on, it fits its own cap and the app's, or nothing changes.
    const taken = await db.execute(
      `UPDATE ${PUBLIC_CREDIT_DAYS_TABLE} SET spent = spent + ? WHERE day = ? AND action = ? AND spent + ? <= ?
        AND (SELECT SUM(spent) FROM ${PUBLIC_CREDIT_DAYS_TABLE} WHERE day = ?) + ? <= ?
        AND EXISTS (SELECT 1 FROM ${PUBLIC_CREDIT_SWITCHES_TABLE} WHERE action = ? AND active = 1)`,
      [credits, day, d.id, credits, cap, day, credits, PUBLIC_DAILY_MAX, d.id],
    );
    if (taken.changes === 1) return true;
    await db.execute(`UPDATE ${PUBLIC_CREDIT_DAYS_TABLE} SET refused = refused + 1 WHERE day = ? AND action = ?`, [day, d.id]);
    const first = await db.execute(`UPDATE ${PUBLIC_CREDIT_DAYS_TABLE} SET reached_at = ? WHERE day = ? AND action = ? AND reached_at IS NULL`, [at.getTime(), day, d.id]);
    if (first.changes === 1) {
      const row = await db.first<{ spent: number }>(`SELECT spent FROM ${PUBLIC_CREDIT_DAYS_TABLE} WHERE day = ? AND action = ?`, [day, d.id]);
      const by = Number(row?.spent ?? 0) + credits > cap ? 'action' : 'app';
      options.reached?.({ action: d.id, plugin: d.plugin, day, cap: by === 'action' ? cap : PUBLIC_DAILY_MAX, by });
    }
    return false;
  }

  return {
    seal(call) {
      meterOf(call.context.container);
    },

    async answer(call: ActionCall<{ readonly container: Container }>, input: ActionInput, paid: () => Promise<unknown>): Promise<PaidAnswer> {
      const d = call.action;
      if (!spendsInPublic(d)) return none('off');
      const meter = meterOf(call.context.container);
      const at = now();
      const question = await sha256Hex(canonicalJson({ locale: call.locale, input: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, sameQuestion(v)])) }));
      try {
        await ensurePublicCreditTables(db);
        const row = await db.first<{ active: number; daily: number; answer: string | null }>(
          `SELECT s.active, s.daily, a.answer FROM ${PUBLIC_CREDIT_SWITCHES_TABLE} s LEFT JOIN ${PUBLIC_CREDIT_ANSWERS_TABLE} a ON a.action = s.action AND a.question = ? AND a.expires_at > ? WHERE s.action = ?`,
          [question, at.getTime(), d.id],
        );
        if (row === null || Number(row.active) !== 1) return none('off');
        if (row.answer !== null) return { status: 'remembered', data: JSON.parse(row.answer) as unknown };
        if (at.getTime() < (paused.get(db)?.get(d.id) ?? 0)) return none('unavailable');
        if (!(await hold(d, Number(row.daily), at))) return none('capped');
      } catch (error) {
        options.onError?.(error, d.id);
        return none('unavailable');
      }

      let data: unknown = null;
      meter.open(d.services);
      try {
        data = await paid();
      } catch (error) {
        options.onError?.(error, d.id);
      }
      const outcome = await meter.close();
      const held = d.public_credits.per_run;
      const charged = outcome === null ? 0 : (outcome.charged ?? held);
      if (charged > held) options.onError?.(new Error(`@solobrand/actions: a run of "${d.id}" cost ${charged} credits, over its per_run of ${held}`), d.id);
      if (outcome?.pause === true) {
        const until = paused.get(db) ?? new Map<string, number>();
        paused.set(db, until.set(d.id, at.getTime() + PAUSE_MS));
      }
      const answer = data === null || data === undefined ? undefined : JSON.stringify(data);
      try {
        // What it really cost, over the held estimate too: the day's count never says less than was spent.
        if (charged !== held) await db.execute(`UPDATE ${PUBLIC_CREDIT_DAYS_TABLE} SET spent = MAX(0, spent + ?) WHERE day = ? AND action = ?`, [charged - held, utcDay(at), d.id]);
        if (outcome?.ok === true && answer !== undefined && answer.length <= ANSWER_MAX) {
          await db.execute(
            `INSERT INTO ${PUBLIC_CREDIT_ANSWERS_TABLE} (action, question, answer, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT (action, question) DO UPDATE SET answer = excluded.answer, expires_at = excluded.expires_at`,
            [d.id, question, answer, at.getTime() + PUBLIC_ANSWER_HOURS * 3_600_000],
          );
        }
      } catch (error) {
        options.onError?.(error, d.id); // the hold stays whole: it counts at least what was spent
      }
      return answer === undefined ? none('unavailable') : { status: 'answered', data: JSON.parse(answer) as unknown };
    },
  };
}

/** Expired answers, and day rows older than `keepDays`, for the daily cron. */
export async function prunePublicCredits(db: Database, options: { readonly now: Date; readonly keepDays?: number }): Promise<number> {
  await ensurePublicCreditTables(db);
  const answers = await db.execute(`DELETE FROM ${PUBLIC_CREDIT_ANSWERS_TABLE} WHERE expires_at <= ?`, [options.now.getTime()]);
  const days = await db.execute(`DELETE FROM ${PUBLIC_CREDIT_DAYS_TABLE} WHERE day < ?`, [utcDay(new Date(options.now.getTime() - (options.keepDays ?? 90) * 86_400_000))]);
  return answers.changes + days.changes;
}
