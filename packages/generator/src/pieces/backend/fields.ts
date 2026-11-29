/**
 * Field specs: `"string|max:120"`, `"integer|min:1"`, `"money"`, `"enum:a,b,c"`,
 * `"datetime|nullable"`. The first segment is the type; the rest are modifiers.
 *
 * Modifiers the generator understands: `nullable`, `unique`, `index`, `hidden`, `readonly`,
 * `min:n`, `max:n`, `default:v`. Any other segment is a validation rule and is
 * passed through to the FormRequest rules unchanged (`starts_with:x`, `alpha_dash`…).
 */
import type { Cast } from './types.js';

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

const TYPES: Readonly<Record<string, FieldType>> = {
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

export interface Field {
  readonly name: string;
  readonly type: FieldType;
  readonly nullable: boolean;
  readonly unique: boolean;
  readonly index: boolean;
  readonly hidden: boolean;
  /** Written only by the server (a hueco): not fillable, not in the store/update rules, not in the form. */
  readonly readonly: boolean;
  readonly min: number | null;
  readonly max: number | null;
  readonly default: string | number | boolean | null | undefined;
  readonly values: readonly string[]; // enum
  /** Extra validation rules, in spec order. */
  readonly rules: readonly string[];
}

export class FieldSpecError extends Error {
  constructor(model: string, field: string, reason: string) {
    super(`models.${model}.fields.${field}: ${reason}`);
    this.name = 'FieldSpecError';
  }
}

function num(model: string, field: string, raw: string, what: string): number {
  const n = Number(raw);
  if (raw.trim() === '' || !Number.isFinite(n)) throw new FieldSpecError(model, field, `${what} must be a number, got "${raw}"`);
  return n;
}

export function parseField(model: string, name: string, spec: string): Field {
  const [head = '', ...mods] = spec.split('|').map((s) => s.trim());
  const colon = head.indexOf(':');
  const typeName = colon === -1 ? head : head.slice(0, colon);
  const type = TYPES[typeName];
  if (!type) throw new FieldSpecError(model, name, `unknown type "${typeName}"`);

  let values: string[] = [];
  if (type === 'enum') {
    values = colon === -1 ? [] : head.slice(colon + 1).split(',').map((v) => v.trim()).filter((v) => v.length > 0);
    if (values.length === 0) throw new FieldSpecError(model, name, 'enum needs values: "enum:a,b,c"');
  }

  let nullable = false;
  let unique = false;
  let index = false;
  let hidden = false;
  let readOnly = false;
  let min: number | null = null;
  let max: number | null = null;
  let def: Field['default'] = undefined;
  const rules: string[] = [];

  for (const mod of mods) {
    if (mod === '') continue;
    const [key = '', ...restParts] = mod.split(':');
    const arg = restParts.join(':');
    switch (key) {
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
        min = num(model, name, arg, 'min');
        break;
      case 'max':
        max = num(model, name, arg, 'max');
        break;
      case 'default':
        def = parseDefault(type, arg);
        break;
      case 'required':
        break; // implied by not being nullable
      default:
        rules.push(mod);
    }
  }

  return { name, type, nullable, unique, index, hidden, readonly: readOnly, min, max, default: def, values, rules };
}

function parseDefault(type: FieldType, raw: string): Field['default'] {
  if (raw === 'null') return null;
  if (type === 'boolean') return raw === 'true' || raw === '1';
  if (type === 'integer' || type === 'bigint' || type === 'money') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : raw;
  }
  return raw;
}

/** Strings without an explicit `max` get 255, both in the column and in the rule. */
export function stringLength(f: Field): number | null {
  if (f.type === 'string' || f.type === 'email' || f.type === 'url' || f.type === 'phone') return f.max ?? 255;
  return null;
}

export function castOf(f: Field): Cast | null {
  switch (f.type) {
    case 'integer':
    case 'bigint':
      return 'integer';
    case 'boolean':
      return 'boolean';
    case 'datetime':
      return 'datetime'; // decoded to a Date by @solobrand/db
    case 'json':
      return 'json';
    case 'money':
      return 'money';
    default:
      return null;
  }
}

/** The TypeScript type of the attribute as the model sees it (after casts; `date` stays a YYYY-MM-DD string). */
export function tsTypeOf(f: Field): string {
  let t: string;
  switch (f.type) {
    case 'integer':
    case 'bigint':
    case 'money':
      t = 'number';
      break;
    case 'boolean':
      t = 'boolean';
      break;
    case 'datetime':
      t = 'Date';
      break;
    case 'json':
      t = 'unknown';
      break;
    case 'enum':
      t = f.values.map((v) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`).join(' | ');
      break;
    default:
      t = 'string';
  }
  return f.nullable && t !== 'unknown' ? `${t} | null` : t;
}

/** The validation rules for the field's type (without presence). */
export function typeRules(f: Field): string[] {
  const out: string[] = [];
  const len = stringLength(f);
  switch (f.type) {
    case 'string':
    case 'text':
      out.push('string');
      break;
    case 'email':
      out.push('string', 'email');
      break;
    case 'url':
      out.push('string', 'url');
      break;
    case 'phone':
      out.push('string', 'phone_e164');
      break;
    case 'uuid':
      out.push('string', 'uuid');
      break;
    case 'integer':
    case 'bigint':
      out.push('integer');
      break;
    case 'boolean':
      out.push('boolean');
      break;
    case 'date':
      out.push('date');
      break;
    case 'datetime':
      out.push('datetime');
      break;
    case 'json':
      out.push('json');
      break;
    case 'money':
      out.push('money');
      break;
    case 'enum':
      out.push('string', `in:${f.values.join(',')}`);
      break;
  }
  if (f.min !== null) out.push(`min:${f.min}`);
  if (len !== null) out.push(`max:${len}`);
  else if (f.max !== null) out.push(`max:${f.max}`);
  return [...out, ...f.rules];
}
