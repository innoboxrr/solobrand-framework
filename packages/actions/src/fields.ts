/**
 * An action's `input`/`output` fields at runtime: the same syntax as `app.json` → `fields`
 * (`"string|max:200|nullable"`, `"enum:a,b"`, `"money"`), turned into @solobrand/validation rules.
 * The generator writes these rules into the action's class itself; this is what a hand-written
 * `defineAction` and the output check use. The token `secret` marks a field redacted everywhere
 * it is kept (audit, idempotency, previews).
 */

const TYPES: Readonly<Record<string, readonly string[]>> = {
  string: ['string'],
  text: ['string'],
  email: ['string', 'email'],
  url: ['string', 'url'],
  phone: ['string', 'phone_e164'],
  phone_e164: ['string', 'phone_e164'],
  uuid: ['string', 'uuid'],
  integer: ['integer'],
  int: ['integer'],
  bigint: ['integer'],
  boolean: ['boolean'],
  bool: ['boolean'],
  date: ['date'],
  datetime: ['datetime'],
  json: [],
  money: ['money'],
  enum: ['string'],
  id: ['integer', 'min:1'],
  // An ActionFile (P26-22-P6): the runner checks it is one, never JSON; no other rule applies.
  binary: [],
};

const PASS_THROUGH = new Set([
  'sometimes',
  'between',
  'in',
  'not_in',
  'regex',
  'same',
  'different',
  'alpha',
  'alpha_num',
  'alpha_dash',
  'starts_with',
  'ends_with',
  'numeric',
]);

/** Letters, digits and a few safe marks (as the generator's SEC-009). */
const ENUM_VALUE = /^[\p{L}\p{N}_.-]{1,64}$/u;

export interface ActionField {
  readonly name: string;
  readonly type: string;
  readonly nullable: boolean;
  readonly secret: boolean;
  /** The validation rules, presence first. */
  readonly rules: readonly string[];
}

export type FieldIssue = { readonly key: string; readonly params: Readonly<Record<string, string | number>> };

export type FieldParse = { readonly ok: true; readonly field: ActionField } | { readonly ok: false; readonly issues: readonly FieldIssue[] };

/** Parses one field; every problem is returned, none thrown. */
export function parseActionField(name: string, spec: string): FieldParse {
  const issues: FieldIssue[] = [];
  if (!/^[a-z][a-zA-Z0-9_]*$/.test(name)) issues.push({ key: 'actions.spec.field_name', params: { field: name } });
  const [head = '', ...mods] = spec.split('|').map((s) => s.trim());
  const colon = head.indexOf(':');
  const type = colon === -1 ? head : head.slice(0, colon);
  const base = TYPES[type];
  if (base === undefined) return { ok: false, issues: [...issues, { key: 'actions.spec.field_type', params: { field: name, type } }] };

  const rules: string[] = [...base];
  if (type === 'enum') {
    const values = colon === -1 ? [] : head.slice(colon + 1).split(',').map((v) => v.trim()).filter((v) => v !== '');
    if (values.length === 0 || values.some((v) => !ENUM_VALUE.test(v)) || new Set(values).size !== values.length) {
      issues.push({ key: 'actions.spec.field_enum', params: { field: name } });
    }
    rules.push(`in:${values.join(',')}`);
  }

  let nullable = false;
  let secret = false;
  let optional = false;
  for (const mod of mods) {
    if (mod === '') continue;
    const [key = ''] = mod.split(':');
    if (key === 'nullable') nullable = true;
    else if (key === 'secret') secret = true;
    else if (key === 'required') continue;
    else if (key === 'sometimes') optional = true;
    else if (key === 'min' || key === 'max') {
      const n = Number(mod.slice(key.length + 1));
      if (mod.length === key.length + 1 || !Number.isFinite(n)) issues.push({ key: 'actions.spec.field_rule', params: { field: name, rule: mod } });
      else rules.push(mod);
    } else if (PASS_THROUGH.has(key)) rules.push(mod);
    else issues.push({ key: 'actions.spec.field_rule', params: { field: name, rule: key } });
  }
  if (issues.length > 0) return { ok: false, issues };
  const presence = [...(optional ? ['sometimes'] : []), nullable ? 'nullable' : 'required'];
  return { ok: true, field: { name, type, nullable, secret, rules: [...presence, ...rules] } };
}

/** The fields of a declaration's `input` or `output`, parsed. Throws on a bad spec: check `declarationProblems` first. */
export function parseActionFields(fields: Readonly<Record<string, string>>): ActionField[] {
  return Object.entries(fields).map(([name, spec]) => {
    const parsed = parseActionField(name, spec);
    if (!parsed.ok) throw new Error(`@solobrand/actions: field "${name}": ${parsed.issues.map((i) => i.key).join(', ')}`);
    return parsed.field;
  });
}

/** `{ field: 'required|string|max:200' }` for @solobrand/validation. */
export function rulesOf(fields: readonly ActionField[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) out[f.name] = f.rules.join('|');
  return out;
}
