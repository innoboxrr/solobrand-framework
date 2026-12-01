/**
 * Money (P24-136): an amount is `{ minor, currency }` — an integer in the currency's minor unit
 * (ISO 4217 exponent) and its three-letter code. What is stored or charged is never converted;
 * `convert` exists to SHOW an approximation (`≈`), with the rate's date and source beside it.
 *
 * Pure and runtime-free (Workers and the browser): integer math with BigInt, `Intl` to format.
 */

/** A three-letter ISO 4217 code (`MXN`, `USD`, `EUR`…). */
export type CurrencyCode = string;

export interface Money {
  /** In the currency's minor unit: centavos for MXN, cents for USD, yen for JPY. */
  readonly minor: number;
  readonly currency: CurrencyCode;
}

/**
 * One exchange rate: how many `quote` one `base` buys, as an integer with 8 decimals
 * (`rate_e8 = 1_745_000_000` is 17.45). `asOf` is the day the source published it.
 */
export interface Rate {
  readonly base: CurrencyCode;
  readonly quote: CurrencyCode;
  readonly rate_e8: number;
  readonly asOf: string;
  readonly source: string;
}

/** The decimals of the currencies that do not use two (ISO 4217). Every other code has two. */
const EXPONENTS: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

const CODE = /^[A-Z]{3}$/;

export function isCurrencyCode(v: unknown): v is CurrencyCode {
  return typeof v === 'string' && CODE.test(v);
}

/** The currency's minor-unit exponent: 2 for MXN and USD, 0 for JPY and CLP, 3 for KWD. */
export function minorUnits(currency: CurrencyCode): number {
  return EXPONENTS[currency] ?? 2;
}

/** An amount, checked: a safe integer and a valid code (a float for money is a bug, not something to round). */
export function money(minor: number, currency: CurrencyCode): Money {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`money: ${String(minor)} is not an integer amount in minor units`);
  if (!isCurrencyCode(currency)) throw new RangeError(`money: ${String(currency)} is not an ISO 4217 code`);
  return { minor, currency };
}

const E8 = 100_000_000n;

/** a / b rounded half away from zero, in BigInt. */
function divRound(a: bigint, b: bigint): bigint {
  const negative = a < 0n !== b < 0n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  const q = (x * 2n + y) / (2n * y);
  return negative ? -q : q;
}

/** Looks up a rate in either direction; `null` when the set has neither. */
function pair(rates: readonly Rate[], from: CurrencyCode, to: CurrencyCode): { num: bigint; den: bigint; rates: Rate[] } | null {
  for (const r of rates) {
    if (r.rate_e8 <= 0) continue;
    if (r.base === from && r.quote === to) return { num: BigInt(r.rate_e8), den: E8, rates: [r] };
    if (r.base === to && r.quote === from) return { num: E8, den: BigInt(r.rate_e8), rates: [r] };
  }
  return null;
}

export interface Converted {
  readonly money: Money;
  /** The rates used (one, or two through a common currency): show their date and source. */
  readonly rates: readonly Rate[];
}

/**
 * `m` in `to`, for DISPLAY: a direct rate, its inverse, or a cross through a currency both share
 * (MXN→USD through EUR). Integer math, rounded half up to the target's minor unit. `null` when the
 * rates cannot connect the two. Never use it to decide what is charged.
 */
export function convert(m: Money, to: CurrencyCode, rates: readonly Rate[]): Converted | null {
  if (m.currency === to) return { money: m, rates: [] };
  let path = pair(rates, m.currency, to);
  if (path === null) {
    const middles = new Set(rates.flatMap((r) => [r.base, r.quote]));
    for (const mid of middles) {
      if (mid === m.currency || mid === to) continue;
      const a = pair(rates, m.currency, mid);
      const b = a === null ? null : pair(rates, mid, to);
      if (a !== null && b !== null) {
        path = { num: a.num * b.num, den: a.den * b.den, rates: [...a.rates, ...b.rates] };
        break;
      }
    }
  }
  if (path === null) return null;
  const scale = BigInt(minorUnits(to)) - BigInt(minorUnits(m.currency));
  let num = BigInt(m.minor) * path.num;
  let den = path.den;
  if (scale > 0n) num *= 10n ** scale;
  else if (scale < 0n) den *= 10n ** -scale;
  const minor = Number(divRound(num, den));
  return { money: { minor, currency: to }, rates: path.rates };
}

export interface FormatMoneyOptions {
  /** A converted amount: prefixed with `≈` and shown in whole units. */
  readonly approx?: boolean;
  /** Whole units only (no decimals), e.g. listing prices. */
  readonly whole?: boolean;
}

/** `$4,500,000.00` / `≈ US$245,300` in the locale's format, with the currency's own decimals. */
export function formatMoney(m: Money, locale: string, opts: FormatMoneyOptions = {}): string {
  const exp = minorUnits(m.currency);
  const whole = opts.approx === true || opts.whole === true;
  const value = m.minor / 10 ** exp;
  const text = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: m.currency,
    minimumFractionDigits: whole ? 0 : exp,
    maximumFractionDigits: whole ? 0 : exp,
  }).format(whole ? Math.round(value) : value);
  return opts.approx === true ? `≈ ${text}` : text;
}

/**
 * A price rule for GENERATED price lists (a converted price turned into a real one): `none`, end in
 * `.99`, or round up to a multiple of 10 or 100 whole units. Never applied to an `≈` display.
 */
export type PriceRounding = 'none' | '0.99' | '10' | '100';

export function roundPrice(m: Money, rule: PriceRounding): Money {
  if (rule === 'none') return m;
  const unit = 10 ** minorUnits(m.currency);
  if (rule === '0.99') {
    if (unit === 1) return m;
    const whole = Math.ceil(m.minor / unit);
    return { minor: whole * unit - 1, currency: m.currency };
  }
  const step = (rule === '10' ? 10 : 100) * unit;
  return { minor: Math.ceil(m.minor / step) * step, currency: m.currency };
}

export interface DisplayedPrice {
  /** What to show first: the amount in the visitor's currency (with `≈` when converted) or the original. */
  readonly text: string;
  /** Converted for display: say so, and show `original` and `asOf` beside it. */
  readonly approx: boolean;
  /** The amount as stored (what is charged), when `text` is a conversion. */
  readonly original: string | null;
  /** The oldest date of the rates used, when converted. */
  readonly asOf: string | null;
}

/**
 * A price for a visitor who wants `wanted`: the conversion (`≈`, whole units) with the original and
 * the rate's date beside it, or the original alone when it is already in `wanted` or the rates
 * cannot connect the two. What is charged is always the original.
 */
export function displayPrice(m: Money, wanted: CurrencyCode, rates: readonly Rate[], locale: string, opts: { readonly whole?: boolean } = {}): DisplayedPrice {
  const original = formatMoney(m, locale, opts.whole === true ? { whole: true } : {});
  const converted = m.currency === wanted ? null : convert(m, wanted, rates);
  if (converted === null) return { text: original, approx: false, original: null, asOf: null };
  const asOf = converted.rates.map((r) => r.asOf).sort()[0] ?? null;
  return { text: formatMoney(converted.money, locale, { approx: true }), approx: true, original, asOf };
}
