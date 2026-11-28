import { AppError } from '@solobrand/core';
import type { Rule, RuleOutcome, ValidationContext } from './contracts.js';

const OK: RuleOutcome = { ok: true };
const fail = (messageKey: string, params?: Readonly<Record<string, string | number>>): RuleOutcome =>
  params ? { ok: false, messageKey, params } : { ok: false, messageKey };
const cast = (value: unknown): RuleOutcome => ({ ok: true, value });

/** A rule definition error is a bug in the app's code, never in the input. */
export function ruleError(rule: string, reason: string): AppError {
  return new AppError('internal', 'validation.bad_rule', { params: { rule, reason } });
}

/** Own-property read: a key inherited from Object.prototype is never "present". */
export function own(data: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : undefined;
}
export function hasOwn(data: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(data, key);
}

const simple = (name: string, check: (value: unknown) => RuleOutcome): Rule => ({
  name,
  validate: (value) => check(value),
});

// ── Presence ───────────────────────────────────────────────────────────

export const presenceRule = (name: 'required' | 'nullable' | 'sometimes'): Rule => ({
  name,
  presence: name,
  validate: () => OK,
});

// ── Types and casts ────────────────────────────────────────────────────

const INT_RE = /^[+-]?\d{1,16}$/;
const NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d{1,4})?$/;

export function toInteger(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) ? value + 0 : undefined;
  if (typeof value === 'string' && INT_RE.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n + 0 : undefined;
  }
  return undefined;
}

export function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.length <= 64 && NUM_RE.test(value)) {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

const TRUE = new Set<unknown>([true, 1, '1', 'true']);
const FALSE = new Set<unknown>([false, 0, '0', 'false']);

const builtinTypes: Record<string, () => Rule> = {
  string: () => simple('string', (v) => (typeof v === 'string' ? OK : fail('validation.string'))),
  integer: () =>
    simple('integer', (v) => {
      const n = toInteger(v);
      return n === undefined ? fail('validation.integer') : cast(n);
    }),
  numeric: () =>
    simple('numeric', (v) => {
      const n = toNumber(v);
      return n === undefined ? fail('validation.numeric') : cast(n);
    }),
  boolean: () =>
    simple('boolean', (v) => (TRUE.has(v) ? cast(true) : FALSE.has(v) ? cast(false) : fail('validation.boolean'))),
  array: () => simple('array', (v) => (Array.isArray(v) ? OK : fail('validation.array'))),
  money: () =>
    simple('money', (v) => {
      const n = toInteger(v);
      return n === undefined ? fail('validation.money') : cast(n);
    }),
  json: () =>
    simple('json', (v) => {
      if (typeof v !== 'string') return fail('validation.json');
      try {
        JSON.parse(v);
        return OK;
      } catch {
        return fail('validation.json');
      }
    }),
};

// ── Formats ────────────────────────────────────────────────────────────

// Linear-time patterns, and every format caps the length before matching.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const E164_RE = /^\+[1-9]\d{1,14}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/;

export function isEmail(v: unknown): boolean {
  if (typeof v !== 'string' || v.length > 254) return false;
  const at = v.lastIndexOf('@');
  if (at < 1 || at > 64) return false;
  const local = v.slice(0, at);
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  return EMAIL_RE.test(v);
}

export function isUrl(v: unknown): boolean {
  if (typeof v !== 'string' || v.length > 2048 || /\s/.test(v)) return false;
  try {
    const u = new URL(v);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.length > 0;
  } catch {
    return false;
  }
}

function validCalendarDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
}

export function isDate(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  const m = DATE_RE.exec(v);
  return !!m && validCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

export function isDateTime(v: unknown): boolean {
  if (typeof v !== 'string' || v.length > 40) return false;
  const m = DATETIME_RE.exec(v);
  if (!m || !validCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) return false;
  if (Number(m[4]) > 23 || Number(m[5]) > 59 || (m[6] !== undefined && Number(m[6]) > 59)) return false;
  const tz = m[7];
  if (tz && tz !== 'Z') {
    const digits = tz.replace(':', '');
    if (Number(digits.slice(1, 3)) > 23 || Number(digits.slice(3, 5)) > 59) return false;
  }
  return true;
}

const textOf = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;

const pattern = (name: string, re: RegExp): Rule =>
  simple(name, (v) => {
    const s = textOf(v);
    return s !== undefined && re.test(s) ? OK : fail(`validation.${name}`);
  });

const builtinFormats: Record<string, () => Rule> = {
  email: () => simple('email', (v) => (isEmail(v) ? OK : fail('validation.email'))),
  url: () => simple('url', (v) => (isUrl(v) ? OK : fail('validation.url'))),
  uuid: () => simple('uuid', (v) => (typeof v === 'string' && UUID_RE.test(v) ? OK : fail('validation.uuid'))),
  date: () => simple('date', (v) => (isDate(v) ? OK : fail('validation.date'))),
  datetime: () => simple('datetime', (v) => (isDateTime(v) ? OK : fail('validation.datetime'))),
  phone_e164: () =>
    simple('phone_e164', (v) => (typeof v === 'string' && E164_RE.test(v) ? OK : fail('validation.phone_e164'))),
  alpha: () => pattern('alpha', /^[\p{L}\p{M}]+$/u),
  alpha_num: () => pattern('alpha_num', /^[\p{L}\p{M}\p{N}]+$/u),
  alpha_dash: () => pattern('alpha_dash', /^[\p{L}\p{M}\p{N}_-]+$/u),
};

// ── Size: min / max / between ──────────────────────────────────────────

/** Code points, not UTF-16 units; stops counting once past `cap`. */
export function codePointLength(s: string, cap = Infinity): number {
  if (!/[\uD800-\uDBFF]/.test(s)) return s.length;
  let n = 0;
  for (const _ of s) {
    n++;
    if (n > cap) break;
  }
  return n;
}

type SizeKind = 'numeric' | 'string' | 'array';

function measure(value: unknown, numericField: boolean, cap: number): { kind: SizeKind; size: number } | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? { kind: 'numeric', size: value } : undefined;
  if (Array.isArray(value)) return { kind: 'array', size: value.length };
  if (typeof value === 'string') {
    if (numericField) {
      const n = toNumber(value);
      return n === undefined ? undefined : { kind: 'numeric', size: n };
    }
    return { kind: 'string', size: codePointLength(value, cap) };
  }
  return undefined;
}

function parseNumberArg(rule: string, arg: string | undefined): number {
  const n = arg === undefined ? undefined : toNumber(arg.trim());
  if (n === undefined) throw ruleError(rule, 'expects a number');
  return n;
}

function sizeRule(name: 'min' | 'max' | 'between', args: readonly string[], numericField: boolean): Rule {
  const lo = name === 'max' ? -Infinity : parseNumberArg(name, args[0]);
  const hi = name === 'min' ? Infinity : parseNumberArg(name, name === 'max' ? args[0] : args[1]);
  if (name === 'between' && lo > hi) throw ruleError(name, 'min greater than max');
  const params: Record<string, number> =
    name === 'min' ? { min: lo } : name === 'max' ? { max: hi } : { min: lo, max: hi };
  return {
    name,
    validate(value) {
      const m = measure(value, numericField, hi === Infinity ? lo + 1 : hi + 1);
      if (!m) return fail(`validation.${name}.${numericField ? 'numeric' : 'string'}`, params);
      return m.size >= lo && m.size <= hi ? OK : fail(`validation.${name}.${m.kind}`, params);
    },
  };
}

// ── Lists and comparisons ──────────────────────────────────────────────

const scalarText = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : undefined;

function membership(name: 'in' | 'not_in', args: readonly string[]): Rule {
  if (args.length === 0) throw ruleError(name, 'expects at least one value');
  const set = new Set(args);
  const one = (v: unknown): boolean => {
    const s = scalarText(v);
    if (s === undefined) return false;
    return name === 'in' ? set.has(s) : !set.has(s);
  };
  return simple(name, (v) => {
    const pass = Array.isArray(v) ? v.length > 0 && v.every(one) : one(v);
    return pass ? OK : fail(`validation.${name}`);
  });
}

export function compileRegex(source: string): RegExp {
  let body = source;
  let flags = '';
  const m = /^\/(.*)\/([a-z]*)$/s.exec(source);
  if (m) {
    body = m[1] ?? '';
    flags = m[2] ?? '';
  }
  if (/[^imsuv]/.test(flags)) throw ruleError('regex', 'only i, m, s, u, v flags are allowed');
  try {
    return new RegExp(body, flags);
  } catch {
    throw ruleError('regex', 'invalid pattern');
  }
}

function regexRule(re: RegExp): Rule {
  return simple('regex', (v) => {
    const s = textOf(v);
    return s !== undefined && re.test(s) ? OK : fail('validation.regex');
  });
}

function affix(name: 'starts_with' | 'ends_with', args: readonly string[]): Rule {
  if (args.length === 0 || args.some((a) => a === '')) throw ruleError(name, 'expects non-empty values');
  return simple(name, (v) => {
    const s = textOf(v);
    const pass = s !== undefined && args.some((a) => (name === 'starts_with' ? s.startsWith(a) : s.endsWith(a)));
    return pass ? OK : fail(`validation.${name}`, { values: args.join(', ') });
  });
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

function fieldArg(rule: string, args: readonly string[]): string {
  const other = args[0];
  if (!other) throw ruleError(rule, 'expects a field name');
  return other;
}

const raw = (field: string, ctx: ValidationContext): unknown => own(ctx.data, field);

export const confirmedRule = (): Rule => ({
  name: 'confirmed',
  validate(_value, field, ctx) {
    const confirmation = `${field}_confirmation`;
    return hasOwn(ctx.data, confirmation) && sameValue(raw(field, ctx), own(ctx.data, confirmation))
      ? OK
      : fail('validation.confirmed');
  },
});

function sameRule(args: readonly string[]): Rule {
  const other = fieldArg('same', args);
  return {
    name: 'same',
    validate: (_v, field, ctx) =>
      hasOwn(ctx.data, other) && sameValue(raw(field, ctx), own(ctx.data, other))
        ? OK
        : fail('validation.same', { other }),
  };
}

function differentRule(args: readonly string[]): Rule {
  const other = fieldArg('different', args);
  return {
    name: 'different',
    validate: (_v, field, ctx) =>
      hasOwn(ctx.data, other) && !sameValue(raw(field, ctx), own(ctx.data, other))
        ? OK
        : fail('validation.different', { other }),
  };
}

// ── Database: unique / exists ──────────────────────────────────────────

/** Table and column names are interpolated into SQL, so only plain identifiers pass. */
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export function quoteIdentifier(rule: string, name: string | undefined): string {
  if (name === undefined || !IDENT_RE.test(name)) throw ruleError(rule, 'invalid table or column name');
  return `"${name}"`;
}

export interface UniqueOptions {
  /** Ignore the row with this id (updates: `unique('users', 'email', { ignore: user.id })`). */
  readonly ignore?: string | number;
  /** The id column for `ignore` (default `id`). */
  readonly idColumn?: string;
}

const lookupValue = (v: unknown): string | number | undefined =>
  typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'boolean' ? Number(v) : undefined;

function requireLookup(rule: string, ctx: ValidationContext): NonNullable<ValidationContext['lookup']> {
  if (!ctx.lookup) throw new AppError('internal', 'validation.lookup_unavailable', { params: { rule } });
  return ctx.lookup;
}

/** `unique:table,column` as a Rule object; usable directly in a rule array. */
export function unique(table: string, column: string, options: UniqueOptions = {}): Rule {
  const t = quoteIdentifier('unique', table);
  const c = quoteIdentifier('unique', column);
  const ignoring = options.ignore !== undefined && options.ignore !== '';
  const idCol = ignoring ? quoteIdentifier('unique', options.idColumn ?? 'id') : '';
  const sql = `SELECT COUNT(*) FROM ${t} WHERE ${c} = ?${ignoring ? ` AND ${idCol} <> ?` : ''}`;
  return {
    name: 'unique',
    async validate(value, _field, ctx) {
      const v = lookupValue(value);
      if (v === undefined) return fail('validation.unique');
      const params: unknown[] = ignoring ? [v, options.ignore] : [v];
      const count = await requireLookup('unique', ctx)(sql, params);
      return count === 0 ? OK : fail('validation.unique');
    },
  };
}

/** `exists:table,column` as a Rule object; an array value must exist entirely. */
export function exists(table: string, column: string): Rule {
  const t = quoteIdentifier('exists', table);
  const c = quoteIdentifier('exists', column);
  return {
    name: 'exists',
    async validate(value, _field, ctx) {
      const values = Array.isArray(value) ? [...new Set(value.map(lookupValue))] : [lookupValue(value)];
      if (values.length === 0 || values.length > 100 || values.some((v) => v === undefined)) {
        return fail('validation.exists');
      }
      // DISTINCT: on a non-unique column, duplicate rows of one value must not "cover" a
      // missing one (SEC-001). `values` is already de-duplicated, so the counts must match.
      const sql = `SELECT COUNT(DISTINCT ${c}) FROM ${t} WHERE ${c} IN (${values.map(() => '?').join(', ')})`;
      const count = await requireLookup('exists', ctx)(sql, values);
      return count === values.length ? OK : fail('validation.exists');
    },
  };
}

// ── The registry of built-ins ──────────────────────────────────────────

export type RuleFactory = (args: readonly string[], numericField: boolean) => Rule;

const noArgs = (make: () => Rule): RuleFactory => () => make();

export const BUILTINS: ReadonlyMap<string, RuleFactory> = new Map<string, RuleFactory>([
  ['required', () => presenceRule('required')],
  ['nullable', () => presenceRule('nullable')],
  ['sometimes', () => presenceRule('sometimes')],
  ['bail', () => ({ name: 'bail', validate: () => OK })],
  ...Object.entries(builtinTypes).map(([k, f]) => [k, noArgs(f)] as const),
  ...Object.entries(builtinFormats).map(([k, f]) => [k, noArgs(f)] as const),
  ['min', (a, n) => sizeRule('min', a, n)],
  ['max', (a, n) => sizeRule('max', a, n)],
  ['between', (a, n) => sizeRule('between', a, n)],
  ['in', (a) => membership('in', a)],
  ['not_in', (a) => membership('not_in', a)],
  ['regex', (a) => regexRule(compileRegex(a[0] ?? ''))],
  ['confirmed', () => confirmedRule()],
  ['same', (a) => sameRule(a)],
  ['different', (a) => differentRule(a)],
  ['starts_with', (a) => affix('starts_with', a)],
  ['ends_with', (a) => affix('ends_with', a)],
  [
    'unique',
    (a) => {
      const ignore = a[2];
      const idColumn = a[3];
      return unique(a[0] ?? '', a[1] ?? '', {
        ...(ignore !== undefined && ignore !== '' && ignore !== 'NULL' ? { ignore } : {}),
        ...(idColumn ? { idColumn } : {}),
      });
    },
  ],
  ['exists', (a) => exists(a[0] ?? '', a[1] ?? '')],
]);

/** Rules that make `min`/`max`/`between` compare values instead of lengths. */
export const NUMERIC_RULES: ReadonlySet<string> = new Set(['integer', 'numeric', 'money']);
