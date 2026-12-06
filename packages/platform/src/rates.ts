/**
 * Exchange rates (P24-136 F1): SoloBrand's `fx.rates` service (a courtesy, no charge) answers the
 * day's rates; the app keeps them in its own D1 (`exchange_rates`) and its cron refreshes them
 * once a day. A failed refresh keeps the last rates and their date: a price shown converted says
 * «rate of <date>», and with no rate at all it is shown in its own currency only.
 *
 * Rates are integers with 8 decimals (`rate_e8`), the shape `@solobrand/core`'s `convert` takes.
 * They are for DISPLAY: what is stored or charged never goes through them.
 *
 * Runtime-pure (Workers): the `Database` contract and the platform client, nothing else.
 */
import { isCurrencyCode, type CurrencyCode, type Rate, type Result } from '@solobrand/core';
import type { Database, Migration } from '@solobrand/db';
import type { PlatformClient } from './index.js';

export const RATES_TABLE = 'exchange_rates';

/** The SoloBrand service that answers the rates. */
export const RATES_SERVICE = 'fx.rates';

/** A day: the cron asks again once the newest row is older than this. */
export const RATES_MAX_AGE_MS = 20 * 60 * 60 * 1000;

/** Past this, a converted price says the date of its rate (`stale`). */
export const RATES_STALE_MS = 72 * 60 * 60 * 1000;

export const createExchangeRatesTable: Migration = {
  name: '2026_12_01_000100_create_exchange_rates_table',
  up(schema) {
    schema.create(RATES_TABLE, (t) => {
      t.id();
      t.string('base', 3);
      t.string('quote', 3);
      t.bigInteger('rate_e8');
      // The day the source published it, and when this app fetched it.
      t.date('as_of');
      t.string('source', 40);
      t.datetime('fetched_at');
      t.unique(['base', 'quote']);
    });
  },
  down(schema) {
    schema.dropIfExists(RATES_TABLE);
  },
};

/** What `fx.rates` answers: `{ base, as_of, source, rates: { USD: 5_731_000, … } }`. */
export interface RatesAnswer {
  readonly base: CurrencyCode;
  readonly as_of: string;
  readonly source: string;
  readonly rates: Readonly<Record<CurrencyCode, number>>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The service's answer, checked; anything else is `null` (never written). */
export function readRatesAnswer(v: unknown): RatesAnswer | null {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!isCurrencyCode(o['base']) || typeof o['as_of'] !== 'string' || !DAY.test(o['as_of'])) return null;
  if (typeof o['source'] !== 'string' || o['source'].trim() === '' || o['source'].length > 40) return null;
  const raw = o['rates'];
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isCurrencyCode(code) && code !== o['base'] && typeof value === 'number' && Number.isSafeInteger(value) && value > 0) rates[code] = value;
  }
  if (Object.keys(rates).length === 0) return null;
  return { base: o['base'], as_of: o['as_of'], source: o['source'].trim(), rates };
}

export interface RefreshRatesOptions {
  /** The app's base currency (`app.json` `currency.base`). */
  readonly base: CurrencyCode;
  /** The currencies the app shows (`currency.display`), without the base. */
  readonly quotes: readonly CurrencyCode[];
  /** Now (the app's clock). */
  readonly now: Date;
}

export interface RefreshRatesResult {
  /** `fresh`: the stored rates are recent, nothing asked; `updated`: written; `failed`: kept the last ones. */
  readonly status: 'fresh' | 'updated' | 'failed';
  readonly asOf: string | null;
  readonly messageKey?: string;
}

/** When the newest stored rate was fetched (null: never). */
async function lastFetch(db: Database): Promise<Date | null> {
  const row = await db.first<{ fetched_at: string | null }>(`SELECT MAX("fetched_at") AS "fetched_at" FROM "${RATES_TABLE}"`);
  return row?.fetched_at ? new Date(row.fetched_at) : null;
}

/**
 * The cron's job: asks `fx.rates` once the stored rates are older than a day, and writes them
 * all at once. A failure (SoloBrand down, not linked, a bad answer) keeps the last rates.
 */
export async function refreshExchangeRates(client: PlatformClient, db: Database, opts: RefreshRatesOptions): Promise<RefreshRatesResult> {
  const quotes = [...new Set(opts.quotes.filter((q) => isCurrencyCode(q) && q !== opts.base))];
  if (quotes.length === 0) return { status: 'fresh', asOf: null };
  const last = await lastFetch(db);
  if (last !== null && opts.now.getTime() - last.getTime() < RATES_MAX_AGE_MS) return { status: 'fresh', asOf: null };
  const result: Result<unknown> = await client.services.call(RATES_SERVICE, { base: opts.base, quotes });
  if (!result.ok) return { status: 'failed', asOf: null, messageKey: result.error.messageKey };
  const answer = readRatesAnswer(result.value);
  if (answer === null || answer.base !== opts.base) return { status: 'failed', asOf: null, messageKey: 'platform.bad_response' };
  const at = opts.now.toISOString();
  const statements = Object.entries(answer.rates).map(([quote, rate]) => ({
    sql: `INSERT INTO "${RATES_TABLE}" ("base", "quote", "rate_e8", "as_of", "source", "fetched_at") VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT ("base", "quote") DO UPDATE SET "rate_e8" = excluded."rate_e8", "as_of" = excluded."as_of", "source" = excluded."source", "fetched_at" = excluded."fetched_at"`,
    params: [answer.base, quote, rate, answer.as_of, answer.source, at],
  }));
  await db.batch(statements);
  return { status: 'updated', asOf: answer.as_of };
}

/** Every stored rate, as `@solobrand/core`'s `Rate` (what `convert` takes). */
export async function readExchangeRates(db: Database): Promise<Rate[]> {
  const rows = await db.select<{ base: string; quote: string; rate_e8: number; as_of: string; source: string }>(
    `SELECT "base", "quote", "rate_e8", "as_of", "source" FROM "${RATES_TABLE}" ORDER BY "base", "quote"`,
  );
  return rows.map((r) => ({ base: r.base, quote: r.quote, rate_e8: Number(r.rate_e8), asOf: r.as_of, source: r.source }));
}

/** Whether a rate is older than three days at `now` (its date is then shown beside the price). */
export function isStaleRate(rate: Rate, now: Date): boolean {
  const t = Date.parse(`${rate.asOf}T23:59:59Z`);
  return Number.isNaN(t) || now.getTime() - t > RATES_STALE_MS;
}

/** The app's currencies (`app.json` → `currency`): the one it stores and charges in, and those it also shows. */
export interface AppCurrency {
  readonly base: CurrencyCode;
  /** Without the base, no repeats. */
  readonly display: readonly CurrencyCode[];
}

/**
 * `app.json`'s `currency` (`{ "base": "MXN", "display": ["USD", "EUR"] }`), checked; `null` when the
 * app declares none or it is not valid (the generator refuses a bad one before it gets here).
 */
export function readAppCurrency(spec: unknown): AppCurrency | null {
  if (spec === null || typeof spec !== 'object') return null;
  const c = (spec as { currency?: unknown }).currency;
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return null;
  const { base, display } = c as { base?: unknown; display?: unknown };
  if (!isCurrencyCode(base)) return null;
  const list = Array.isArray(display) ? display : [];
  const quotes = [...new Set(list.filter((q): q is CurrencyCode => isCurrencyCode(q) && q !== base))];
  return { base, display: quotes };
}
