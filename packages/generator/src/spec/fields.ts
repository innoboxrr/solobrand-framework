/**
 * Typed fields from field-spec strings: `"string|max:120"`, `"integer|min:1"`,
 * `"money"`, `"enum:a,b,c"`, `"datetime|nullable"`.
 *
 * The first segment is the type (with `enum:` values); the rest are modifiers
 * the generator understands (`nullable`, `unique`, `index`, `hidden`, `readonly`, `min:n`,
 * `max:n`, `default:v`, `required`) or validation rules passed to the
 * FormRequest unchanged (`starts_with:x`, `alpha_dash`, …). An unknown rule is
 * an error, not a silent pass-through: `nulable` must not become a rule.
 *
 * Same semantics as the backend pieces' `parseField`; a test keeps them equal.
 */
import type { GeneratorMessageKey } from './messages.js';

export type FieldType =
  | 'string'
  | 'text'
  | 'email'
  | 'url'
  | 'phone'
  | 'uuid'
  | 'integer'
  | 'bigint'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'json'
  | 'money'
  | 'enum';

export const FIELD_TYPES: Readonly<Record<string, FieldType>> = {
  string: 'string',
  text: 'text',
  email: 'email',
  url: 'url',
  phone: 'phone',
  phone_e164: 'phone',
  uuid: 'uuid',
  integer: 'integer',
  int: 'integer',
  bigint: 'bigint',
  boolean: 'boolean',
  bool: 'boolean',
  date: 'date',
  datetime: 'datetime',
  json: 'json',
  money: 'money',
  enum: 'enum',
};

export const MODIFIERS = ['nullable', 'unique', 'index', 'hidden', 'readonly', 'min', 'max', 'default', 'required'] as const;

/** Validation rules a field spec may carry beyond its modifiers (the @solobrand/validation built-ins that make sense per field). */
export const PASS_THROUGH_RULES = [
  'sometimes',
  'between',
  'in',
  'not_in',
  'regex',
  'confirmed',
  'same',
  'different',
  'alpha',
  'alpha_num',
  'alpha_dash',
  'starts_with',
  'ends_with',
  'exists',
  'numeric',
] as const;

/** SEC-009: values that reach generated code and SQL: letters, digits and a few safe marks; no quotes, backslashes or newlines. */
export const ENUM_VALUE = /^[\p{L}\p{N}_.-]{1,64}$/u;
export const DEFAULT_VALUE = /^[\p{L}\p{N}_ .:@+-]{0,128}$/u;

export type DefaultValue = string | number | boolean | null;

export interface ParsedField {
  readonly name: string;
  /** The spec string as written. */
  readonly spec: string;
  readonly type: FieldType;
  readonly nullable: boolean;
  readonly unique: boolean;
  readonly index: boolean;
  readonly hidden: boolean;
  /** Written only by the server (a hueco): not fillable, not in the store/update rules, not in the form. */
  readonly readonly: boolean;
  readonly min: number | null;
  readonly max: number | null;
  /** `undefined` when the spec has no `default:`. */
  readonly default: DefaultValue | undefined;
  readonly values: readonly string[];
  /** Extra validation rules, in spec order. */
  readonly rules: readonly string[];
}

export interface FieldIssue {
  readonly key: GeneratorMessageKey;
  readonly params: Readonly<Record<string, string | number>>;
}

export type FieldParse = { readonly ok: true; readonly field: ParsedField } | { readonly ok: false; readonly issues: readonly FieldIssue[] };

function parseDefault(type: FieldType, raw: string): DefaultValue {
  if (raw === 'null') return null;
  if (type === 'boolean') return raw === 'true' || raw === '1';
  if (type === 'integer' || type === 'bigint' || type === 'money') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : raw;
  }
  return raw;
}

/** Parses one field spec; every problem is returned, none thrown. */
export function parseFieldSpec(name: string, spec: string): FieldParse {
  const issues: FieldIssue[] = [];
  const [head = '', ...mods] = spec.split('|').map((s) => s.trim());
  const colon = head.indexOf(':');
  const typeName = colon === -1 ? head : head.slice(0, colon);
  const type = FIELD_TYPES[typeName];
  if (!type) {
    return { ok: false, issues: [{ key: 'generator.spec.unknown_type', params: { type: typeName, known: Object.keys(FIELD_TYPES).join(', ') } }] };
  }

  let values: string[] = [];
  if (type === 'enum') {
    values = colon === -1 ? [] : head.slice(colon + 1).split(',').map((v) => v.trim()).filter((v) => v.length > 0);
    if (values.length === 0) issues.push({ key: 'generator.spec.enum_values', params: {} });
    const seen = new Set<string>();
    for (const v of values) {
      if (!ENUM_VALUE.test(v)) issues.push({ key: 'generator.spec.unsafe_value', params: { value: v } });
      if (seen.has(v)) issues.push({ key: 'generator.spec.enum_duplicate', params: { value: v } });
      seen.add(v);
    }
  }

  let nullable = false;
  let unique = false;
  let index = false;
  let hidden = false;
  let readOnly = false;
  let min: number | null = null;
  let max: number | null = null;
  let def: DefaultValue | undefined = undefined;
  const rules: string[] = [];
  const used = new Set<string>();
  const known = [...MODIFIERS, ...PASS_THROUGH_RULES].join(', ');

  const number = (modifier: string, raw: string): number | null => {
    const n = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(n)) {
      issues.push({ key: 'generator.spec.bad_number', params: { modifier, value: raw } });
      return null;
    }
    return n;
  };

  for (const mod of mods) {
    if (mod === '') continue;
    const [key = '', ...restParts] = mod.split(':');
    const arg = restParts.join(':');
    const isModifier = (MODIFIERS as readonly string[]).includes(key);
    if (isModifier) {
      if (used.has(key)) issues.push({ key: 'generator.spec.duplicate_modifier', params: { modifier: key } });
      used.add(key);
    }
    switch (isModifier ? key : '') {
      case 'nullable':
        nullable = true;
        break;
      case 'unique':
        unique = true;
        break;
      case 'index':
        index = true;
        break;
      case 'hidden':
        hidden = true;
        break;
      case 'readonly':
        readOnly = true;
        break;
      case 'min':
        min = number('min', arg);
        break;
      case 'max':
        max = number('max', arg);
        break;
      case 'default':
        if (!DEFAULT_VALUE.test(arg)) issues.push({ key: 'generator.spec.unsafe_value', params: { value: arg } });
        def = parseDefault(type, arg);
        break;
      case 'required':
        break; // implied by not being nullable
      default:
        if ((PASS_THROUGH_RULES as readonly string[]).includes(key)) rules.push(mod);
        else issues.push({ key: 'generator.spec.unknown_rule', params: { rule: key, known } });
    }
  }

  if (min !== null && max !== null && min > max) issues.push({ key: 'generator.spec.min_over_max', params: { min, max } });
  if (type === 'enum' && typeof def === 'string' && !values.includes(def)) {
    issues.push({ key: 'generator.spec.enum_default', params: { value: def } });
  }

  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, field: { name, spec, type, nullable, unique, index, hidden, readonly: readOnly, min, max, default: def, values, rules } };
}
