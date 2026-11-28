/**
 * @solobrand/validation — public contracts (FROZEN by F0).
 *
 * Laravel-style rules: `'required|email|max:255'`, `['required', unique('users', 'email')]`.
 * A rule set compiles to a typed schema; failures are message KEYS per field.
 */
import type { Result } from '@solobrand/core';

export type Input = Readonly<Record<string, unknown>>;

/** What a rule may need beyond the value (the app DB for unique/exists, the locale). */
export interface ValidationContext {
  readonly data: Input;
  /** A query runner for rules that look at the database (`unique`, `exists`). */
  readonly lookup?: (sql: string, params: readonly unknown[]) => Promise<number>;
}

export interface Rule {
  readonly name: string;
  /** May transform the value (casts: `integer` turns "3" into 3). */
  validate(value: unknown, field: string, ctx: ValidationContext): RuleOutcome | Promise<RuleOutcome>;
  /** `required`, `nullable` and `sometimes` change whether later rules run. */
  readonly presence?: 'required' | 'nullable' | 'sometimes';
}

export type RuleOutcome =
  | { readonly ok: true; readonly value?: unknown }
  | { readonly ok: false; readonly messageKey: string; readonly params?: Readonly<Record<string, string | number>> };

/** A field's rules: a pipe string, or a list mixing strings and Rule objects. */
export type FieldRules = string | readonly (string | Rule)[];

export type RuleSet = Readonly<Record<string, FieldRules>>;

export interface Validated {
  /** Only the fields that had rules: unknown keys never pass through. */
  readonly data: Readonly<Record<string, unknown>>;
}

export interface Validator {
  validate(input: Input, rules: RuleSet, ctx?: Partial<ValidationContext>): Promise<Result<Validated>>;
  /** Register a named rule usable in pipe strings: `extend('slug', …)` → `'slug'`. */
  extend(name: string, factory: (args: readonly string[]) => Rule): void;
}

/**
 * Built-in rule names every implementation supports (F1 implements them):
 * required, nullable, sometimes, string, integer, numeric, boolean, array, email,
 * url, uuid, date, datetime, min:n, max:n, between:a,b, in:a,b, not_in:a,b,
 * regex:pattern, confirmed, same:field, different:field, alpha, alpha_num,
 * alpha_dash, starts_with:x, ends_with:x, unique:table,column, exists:table,column,
 * money (integer minor units), phone_e164, json.
 */
export type BuiltInRule = string;
