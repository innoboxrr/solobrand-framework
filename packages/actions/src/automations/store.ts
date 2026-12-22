/**
 * Where automations live (D1): the definitions and their queue. A run is written before anything
 * happens, once per automation and event (`UNIQUE`), and claimed with one UPDATE before it runs: twice
 * is worse than never, so a run nobody finished is reported (`interrupted`), not repeated.
 */
import type { Database, Primitive as SqlValue } from '@solobrand/db';
import type { ActionLocale } from '../contracts.js';
import type { AutomationCondition, AutomationDefinition, AutomationTrigger } from './definition.js';

export const AUTOMATIONS_TABLE = 'sb_automations';
export const AUTOMATION_RUNS_TABLE = 'sb_automation_runs';
export const AUTOMATION_EVENTS_TABLE = 'sb_automation_events';
/** Places kept of an event. */
const PLACES_MAX = 40;
/** Automations an app may have. */
export const AUTOMATIONS_MAX = 100;
/** Runs one automation may start in an hour: past it, what happens is not automated. */
export const RUNS_PER_HOUR = 60;
/** Automations in a row, each fired by what the one before did. */
export const CHAIN_MAX = 3;
/** How long a run waits for its person. */
export const WAITING_DAYS = 7;
export const RUNS_KEEP_DAYS = 90;
const LEASE_MS = 10 * 60_000;

/**
 * `queued` → `running` → `done` | `failed`; `waiting` for a person → `running` | `declined` |
 * `expired`; `cancelled`: its automation changed, or was turned off, first.
 */
export type RunStatus = 'queued' | 'waiting' | 'running' | 'done' | 'failed' | 'declined' | 'cancelled' | 'expired';

export interface Automation extends AutomationDefinition {
  readonly id: number;
  /** Who it runs as. */
  readonly created_by: number;
  readonly locale: ActionLocale;
  readonly enabled: boolean;
  /** Why the app turned it off by itself: its person is gone, or no longer manages the app. */
  readonly stopped: 'person' | null;
  readonly version: number;
}

export interface AutomationRun {
  readonly id: number;
  readonly automation_id: number;
  readonly action: string;
  readonly input: Readonly<Record<string, unknown>>;
  /** The automations that led to it, itself last. */
  readonly chain: readonly number[];
  readonly attempts: number;
}

const DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS ${AUTOMATIONS_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    created_by INTEGER NOT NULL,
    locale TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    stopped TEXT,
    version INTEGER NOT NULL,
    fires_on TEXT NOT NULL,
    hour INTEGER,
    conditions TEXT NOT NULL,
    action TEXT NOT NULL,
    input TEXT NOT NULL,
    last_slot TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ${AUTOMATIONS_TABLE}_fires_on ON ${AUTOMATIONS_TABLE} (fires_on, enabled)`,
  // AUTOINCREMENT: an id is never used again, and the run's idempotency key is made of it.
  `CREATE TABLE IF NOT EXISTS ${AUTOMATION_RUNS_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    automation_id INTEGER NOT NULL,
    event_id TEXT NOT NULL,
    action TEXT NOT NULL,
    input TEXT,
    chain TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    code TEXT,
    message TEXT,
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    UNIQUE (automation_id, event_id)
  )`,
  `CREATE INDEX IF NOT EXISTS ${AUTOMATION_RUNS_TABLE}_status ON ${AUTOMATION_RUNS_TABLE} (status, next_at)`,
  // The names of the fields seen of an event that declares none.
  `CREATE TABLE IF NOT EXISTS ${AUTOMATION_EVENTS_TABLE} (event TEXT PRIMARY KEY NOT NULL, places TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ${AUTOMATION_RUNS_TABLE}_automation ON ${AUTOMATION_RUNS_TABLE} (automation_id, created_at)`,
];

const ready = new WeakSet<object>();
/** What this isolate already knows was written: an event is learnt once, not on every one. */
const seen = new WeakMap<object, Map<string, ReadonlySet<string>>>();

export async function ensureAutomationTables(db: Database): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of DDL) await db.execute(sql);
  ready.add(db);
}

interface AutomationRow {
  readonly [column: string]: string | number | null;
  readonly id: number;
  readonly name: string;
  readonly created_by: number;
  readonly locale: string;
  readonly enabled: number;
  readonly stopped: string | null;
  readonly version: number;
  readonly fires_on: string;
  readonly hour: number | null;
  readonly conditions: string;
  readonly action: string;
  readonly input: string;
}

/** What an automation is looked up by when something happens. */
const firesOn = (t: AutomationTrigger): string => (t.type === 'event' ? `event:${t.event}` : t.every);
const triggerOf = (on: string, hour: number | null): AutomationTrigger => (on.startsWith('event:') ? { type: 'event', event: on.slice(6) } : on === 'hourly' ? { type: 'schedule', every: 'hourly' } : { type: 'schedule', every: 'daily', hour: Number(hour ?? 0) });

const automationOf = (r: AutomationRow): Automation => ({
  id: Number(r.id),
  name: r.name,
  created_by: Number(r.created_by),
  locale: r.locale === 'en' ? 'en' : 'es',
  enabled: Number(r.enabled) === 1,
  stopped: r.stopped === 'person' ? 'person' : null,
  version: Number(r.version),
  trigger: triggerOf(r.fires_on, r.hour),
  when: JSON.parse(r.conditions) as AutomationCondition[],
  action: r.action,
  input: JSON.parse(r.input) as Automation['input'],
});

/** The hour or day a schedule is in, or null while today's hour has not come. */
export function slotOf(trigger: AutomationTrigger, now: Date): string | null {
  if (trigger.type === 'event') return null;
  const iso = now.toISOString();
  if (trigger.every === 'hourly') return iso.slice(0, 13);
  return now.getUTCHours() >= (trigger.hour ?? 0) ? iso.slice(0, 10) : null;
}

export interface RunView {
  readonly id: number;
  readonly automation_id: number;
  readonly status: RunStatus;
  readonly code: string | null;
  readonly message: string | null;
  readonly created_at: number;
  readonly finished_at: number | null;
}

/** The queue and the definitions over one database. Every state change is one conditional statement. */
export function automationStore(db: Database) {
  const ensure = (): Promise<void> => ensureAutomationTables(db);
  /** Nothing prepared for a definition runs after it changed. */
  const cancelOpen = (id: number, now: number): { sql: string; params: SqlValue[] } => ({
    sql: `UPDATE ${AUTOMATION_RUNS_TABLE} SET status = 'cancelled', input = NULL, finished_at = ? WHERE automation_id = ? AND status IN ('queued', 'waiting')`,
    params: [now, id],
  });

  return {
    async list(): Promise<Automation[]> {
      await ensure();
      return (await db.select<AutomationRow>(`SELECT * FROM ${AUTOMATIONS_TABLE} ORDER BY id DESC`)).map(automationOf);
    },

    async find(id: number): Promise<Automation | null> {
      await ensure();
      const row = await db.first<AutomationRow>(`SELECT * FROM ${AUTOMATIONS_TABLE} WHERE id = ?`, [id]);
      return row === null ? null : automationOf(row);
    },

    /** Null when the app already has all it may. */
    async create(d: AutomationDefinition, by: { readonly id: number; readonly locale: ActionLocale }, now: Date): Promise<number | null> {
      await ensure();
      const r = await db.execute(
        `INSERT INTO ${AUTOMATIONS_TABLE} (name, created_by, locale, enabled, stopped, version, fires_on, hour, conditions, action, input, last_slot, created_at)
         SELECT ?, ?, ?, 1, NULL, 1, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM ${AUTOMATIONS_TABLE}) < ?`,
        // The hour it is made in does not count: the first run is the next one.
        [d.name, by.id, by.locale, firesOn(d.trigger), d.trigger.type === 'schedule' ? (d.trigger.hour ?? null) : null, JSON.stringify(d.when), d.action, JSON.stringify(d.input), slotOf(d.trigger, now), now.getTime(), AUTOMATIONS_MAX],
      );
      return r.changes === 1 ? Number(r.lastRowId) : null;
    },

    async update(id: number, d: AutomationDefinition, locale: ActionLocale, now: Date): Promise<void> {
      await db.batch([
        {
          sql: `UPDATE ${AUTOMATIONS_TABLE} SET name = ?, locale = ?, version = version + 1, fires_on = ?, hour = ?, conditions = ?, action = ?, input = ?, last_slot = ? WHERE id = ?`,
          params: [d.name, locale, firesOn(d.trigger), d.trigger.type === 'schedule' ? (d.trigger.hour ?? null) : null, JSON.stringify(d.when), d.action, JSON.stringify(d.input), slotOf(d.trigger, now), id],
        },
        cancelOpen(id, now.getTime()),
      ]);
    },

    async turn(a: Automation, on: boolean, now: Date, stopped: Automation['stopped'] = null): Promise<void> {
      await db.batch([
        { sql: `UPDATE ${AUTOMATIONS_TABLE} SET enabled = ?, stopped = ?, version = version + 1, last_slot = ? WHERE id = ?`, params: [on ? 1 : 0, stopped, slotOf(a.trigger, now), a.id] },
        cancelOpen(a.id, now.getTime()),
      ]);
    },

    async remove(id: number): Promise<void> {
      await db.batch([
        { sql: `DELETE FROM ${AUTOMATION_RUNS_TABLE} WHERE automation_id = ?`, params: [id] },
        { sql: `DELETE FROM ${AUTOMATIONS_TABLE} WHERE id = ?`, params: [id] },
      ]);
    },

    async learned(): Promise<ReadonlyMap<string, readonly string[]>> {
      await ensure();
      return new Map((await db.select<{ event: string; places: string }>(`SELECT event, places FROM ${AUTOMATION_EVENTS_TABLE}`)).map((r) => [r.event, JSON.parse(r.places) as string[]]));
    },

    /** Adds the places seen of an event to the ones before. */
    async learn(event: string, places: readonly string[]): Promise<void> {
      const mine = seen.get(db) ?? new Map<string, ReadonlySet<string>>();
      seen.set(db, mine);
      const before = mine.get(event);
      if (before !== undefined && (before.size >= PLACES_MAX || places.every((p) => before.has(p)))) return;
      const all = new Set([...((await this.learned()).get(event) ?? []), ...places].slice(0, PLACES_MAX));
      await db.execute(`INSERT INTO ${AUTOMATION_EVENTS_TABLE} (event, places) VALUES (?, ?) ON CONFLICT (event) DO UPDATE SET places = excluded.places`, [event, JSON.stringify([...all])]);
      mine.set(event, all);
    },

    /** The ones on, for an event. */
    async listening(event: string): Promise<Automation[]> {
      await ensure();
      return (await db.select<AutomationRow>(`SELECT * FROM ${AUTOMATIONS_TABLE} WHERE fires_on = ? AND enabled = 1 ORDER BY id`, [`event:${event}`])).map(automationOf);
    },

    /** The scheduled ones whose hour has come and has not been taken; each is taken here, once. */
    async due(now: Date): Promise<{ readonly automation: Automation; readonly slot: string }[]> {
      await ensure();
      const out: { automation: Automation; slot: string }[] = [];
      for (const row of await db.select<AutomationRow>(`SELECT * FROM ${AUTOMATIONS_TABLE} WHERE fires_on IN ('hourly', 'daily') AND enabled = 1 ORDER BY id`)) {
        const automation = automationOf(row);
        const slot = slotOf(automation.trigger, now);
        if (slot === null || row['last_slot'] === slot) continue;
        const taken = await db.execute(`UPDATE ${AUTOMATIONS_TABLE} SET last_slot = ? WHERE id = ? AND version = ? AND last_slot IS NOT ?`, [slot, automation.id, automation.version, slot]);
        if (taken.changes === 1) out.push({ automation, slot });
      }
      return out;
    },

    /**
     * Writes a run. Null: it already was, the automation changed meanwhile, or it has had all its runs
     * of the hour (told once an hour, as a run that failed).
     */
    async enqueue(a: Automation, eventId: string, input: Readonly<Record<string, unknown>>, chain: readonly number[], status: 'queued' | 'waiting', now: Date): Promise<number | null> {
      const at = now.getTime();
      const recent = `(SELECT COUNT(*) FROM ${AUTOMATION_RUNS_TABLE} WHERE automation_id = ? AND created_at > ?)`;
      const insert = (values: { event: string; input: string | null; status: string; code: string | null; finished: number | null }, room: '<' | '>=') =>
        db.execute(
          `INSERT INTO ${AUTOMATION_RUNS_TABLE} (automation_id, event_id, action, input, chain, status, next_at, code, created_at, finished_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ${AUTOMATIONS_TABLE} WHERE id = ? AND version = ? AND enabled = 1) AND ${recent} ${room} ?
           ON CONFLICT (automation_id, event_id) DO NOTHING`,
          [a.id, values.event, a.action, values.input, JSON.stringify([...chain, a.id]), values.status, at, values.code, at, values.finished, a.id, a.version, a.id, at - 3_600_000, RUNS_PER_HOUR],
        );
      const r = await insert({ event: eventId, input: JSON.stringify(input), status, code: null, finished: null }, '<');
      if (r.changes === 1) return Number(r.lastRowId);
      await insert({ event: `limit:${now.toISOString().slice(0, 13)}`, input: null, status: 'failed', code: 'hourly_limit', finished: at }, '>=');
      return null;
    },

    /** Takes a run for whoever asks first, and for nobody else. */
    async claim(id: number, from: 'queued' | 'waiting', now: Date): Promise<AutomationRun | null> {
      const at = now.getTime();
      const r = await db.execute(`UPDATE ${AUTOMATION_RUNS_TABLE} SET status = 'running', attempts = attempts + 1, next_at = ? WHERE id = ? AND status = ? AND (status = 'waiting' OR next_at <= ?)`, [at + LEASE_MS, id, from, at]);
      return r.changes === 1 ? this.run(id) : null;
    },

    async run(id: number): Promise<AutomationRun | null> {
      await ensure();
      const row = await db.first<{ id: number; automation_id: number; action: string; input: string | null; chain: string; attempts: number }>(`SELECT id, automation_id, action, input, chain, attempts FROM ${AUTOMATION_RUNS_TABLE} WHERE id = ?`, [id]);
      if (row === null) return null;
      return { id: Number(row.id), automation_id: Number(row.automation_id), action: row.action, input: JSON.parse(row.input ?? '{}') as AutomationRun['input'], chain: JSON.parse(row.chain) as number[], attempts: Number(row.attempts) };
    },

    /** A run that is waiting for this person. */
    async waitingFor(id: number, person: number): Promise<AutomationRun | null> {
      await ensure();
      const row = await db.first<{ id: number }>(`SELECT r.id FROM ${AUTOMATION_RUNS_TABLE} r JOIN ${AUTOMATIONS_TABLE} a ON a.id = r.automation_id WHERE r.id = ? AND r.status = 'waiting' AND a.created_by = ?`, [id, person]);
      return row === null ? null : this.run(id);
    },

    async countWaiting(person: number): Promise<number> {
      await ensure();
      const row = await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${AUTOMATION_RUNS_TABLE} r JOIN ${AUTOMATIONS_TABLE} a ON a.id = r.automation_id WHERE r.status = 'waiting' AND a.created_by = ?`, [person]);
      return Number(row?.n ?? 0);
    },

    /** The end of a run: what it was filled with is not kept (the audit has it, without its secrets). */
    async finish(id: number, from: 'running' | 'waiting', status: 'done' | 'failed' | 'declined', now: Date, why: { readonly code?: string; readonly message?: string } = {}): Promise<boolean> {
      const r = await db.execute(`UPDATE ${AUTOMATION_RUNS_TABLE} SET status = ?, code = ?, message = ?, input = NULL, finished_at = ? WHERE id = ? AND status = ?`, [status, why.code ?? null, why.message?.slice(0, 500) ?? null, now.getTime(), id, from]);
      return r.changes === 1;
    },

    /** Back to the queue for later, or to its person; the attempt is kept. */
    async putBack(id: number, to: 'queued' | 'waiting', at: Date): Promise<void> {
      await db.execute(`UPDATE ${AUTOMATION_RUNS_TABLE} SET status = ?, next_at = ? WHERE id = ? AND status = 'running'`, [to, at.getTime(), id]);
    },

    async ready(now: Date, limit: number): Promise<number[]> {
      await ensure();
      return (await db.select<{ id: number }>(`SELECT id FROM ${AUTOMATION_RUNS_TABLE} WHERE status = 'queued' AND next_at <= ? ORDER BY next_at, id LIMIT ?`, [now.getTime(), limit])).map((r) => Number(r.id));
    },

    /** Runs nobody finished and people who never answered; with `prune`, what is too old to keep. */
    async sweep(now: Date, prune: boolean): Promise<void> {
      await ensure();
      const at = now.getTime();
      await db.batch([
        { sql: `UPDATE ${AUTOMATION_RUNS_TABLE} SET status = 'failed', code = 'interrupted', input = NULL, finished_at = ? WHERE status = 'running' AND next_at <= ?`, params: [at, at] },
        { sql: `UPDATE ${AUTOMATION_RUNS_TABLE} SET status = 'expired', input = NULL, finished_at = ? WHERE status = 'waiting' AND created_at <= ?`, params: [at, at - WAITING_DAYS * 86_400_000] },
        ...(prune ? [{ sql: `DELETE FROM ${AUTOMATION_RUNS_TABLE} WHERE finished_at IS NOT NULL AND created_at <= ?`, params: [at - RUNS_KEEP_DAYS * 86_400_000] }] : []),
      ]);
    },

    /** What waits for this person, then the latest runs of every automation. */
    async history(person: number, limit: number): Promise<RunView[]> {
      await ensure();
      const columns = 'r.id, r.automation_id, r.status, r.code, r.message, r.created_at, r.finished_at';
      type Row = { id: number; automation_id: number; status: string; code: string | null; message: string | null; created_at: number; finished_at: number | null };
      const waiting = await db.select<Row>(`SELECT ${columns} FROM ${AUTOMATION_RUNS_TABLE} r JOIN ${AUTOMATIONS_TABLE} a ON a.id = r.automation_id WHERE r.status = 'waiting' AND a.created_by = ? ORDER BY r.id LIMIT ?`, [person, limit]);
      const latest = await db.select<Row>(`SELECT ${columns} FROM ${AUTOMATION_RUNS_TABLE} r ORDER BY r.id DESC LIMIT ?`, [limit]);
      const shown = new Set(waiting.map((r) => Number(r.id)));
      return [...waiting, ...latest.filter((r) => !shown.has(Number(r.id)))].map((r) => ({
        id: Number(r.id),
        automation_id: Number(r.automation_id),
        status: r.status as RunStatus,
        code: r.code,
        message: r.message,
        created_at: Number(r.created_at),
        finished_at: r.finished_at === null ? null : Number(r.finished_at),
      }));
    },
  };
}

export type AutomationStore = ReturnType<typeof automationStore>;
