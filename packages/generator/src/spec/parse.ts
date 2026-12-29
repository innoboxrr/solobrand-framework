/**
 * app.json → AppSpec. Two passes: the zod shape (types, unknown keys, names),
 * then the meaning (field specs, relations, owner, scopes, searchable). Every
 * problem is collected with its JSON path; nothing stops at the first one.
 */
import { AppError, err, ok, type Result } from '@solobrand/core';
import { z } from 'zod';
import type { ActionName, AppSpec, ModelSpec } from '../contracts.js';
import { actionsMessages, declarationProblems, UNDONE_IRREVERSIBLE, UNDONE_NOTHING, type ActionSpec } from '@solobrand/actions';
import { crudActionIds } from '../pieces/backend/action-ids.js';
import { parseFieldSpec, type ParsedField } from './fields.js';
import { renderMessage, type GeneratorMessageKey } from './messages.js';

export const ACTIONS = ['index', 'show', 'store', 'update', 'destroy'] as const satisfies readonly ActionName[];

/** The auth users table (F3): `belongs_to: ["User"]` points at it without declaring a model. */
export const USER_MODEL = 'User';

/** Columns the framework writes itself. */
export const RESERVED_COLUMNS = ['id', 'created_at', 'updated_at', 'deleted_at'] as const;

/*
 * SEC-009: names reach generated TypeScript (class names, imports) and file
 * paths. Only plain identifiers pass, at most 64 characters, never a word that
 * would shadow what generated code imports or a JS reserved word.
 */
export const APP_NAME = /^(?=.{1,64}$)[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const MODEL_NAME = /^(?=.{1,64}$)[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)*$/;
export const FIELD_NAME = /^(?=.{1,64}$)[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
export const EVENT_NAME = /^(?=.{1,128}$)[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
export const SCOPE_NAME = /^(?=.{1,64}$)[a-z0-9_]+(?::[a-z0-9_*]+)?$/;

/** Model names generated code already uses (imports from @solobrand/*, JS and Workers globals). */
export const RESERVED_MODELS: readonly string[] = [
  'User', 'Model', 'Schema', 'Blueprint', 'Migration', 'Database', 'QueryBuilder', 'Cast', 'Row',
  'Router', 'Kernel', 'Gate', 'Policy', 'Principal', 'Rule', 'RuleSet', 'AppError', 'HttpContext', 'FormRequest',
  'Object', 'Array', 'Function', 'Promise', 'Date', 'Error', 'Map', 'Set', 'Symbol', 'String', 'Number',
  'Boolean', 'Math', 'Proxy', 'Reflect', 'Record', 'Partial', 'Readonly', 'Omit', 'Pick',
  'Request', 'Response', 'Headers', 'Crypto', 'Event', 'Infinity',
];

/** JS reserved words and prototype names: never a field, owner or search name. */
export const RESERVED_FIELDS: readonly string[] = [
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum',
  'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null',
  'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield',
  'let', 'static', 'implements', 'interface', 'package', 'private', 'protected', 'public', 'await', 'arguments', 'eval',
  'constructor', 'prototype', 'hasownproperty', 'tostring', 'valueof', 'attributes', 'query',
];

export interface SpecIssue {
  /** JSON path, like `models.Booking.fields.total` or `models.DiningTable.actions[2]`. */
  readonly path: string;
  readonly key: GeneratorMessageKey;
  readonly params: Readonly<Record<string, string | number>>;
  /** The same issue rendered in English, for logs and AI tools. */
  readonly message: string;
}

const action = z.enum(ACTIONS);
const actionMap = <T extends z.ZodTypeAny>(value: T) => z.object({ index: value, show: value, store: value, update: value, destroy: value }).partial().strict();

const label = z.string().min(1).max(120);
const labelsSchema = z
  .object({
    title: label.optional(),
    singular: label.optional(),
    fields: z.record(z.string(), label).optional(),
    enum: z.record(z.string(), z.record(z.string(), label)).optional(),
  })
  .strict();

const modelApproval = z.enum(['none', 'publish', 'write', 'purchase', 'money', 'access']);

const modelSchema = z
  .object({
    fields: z.record(z.string(), z.string()),
    belongs_to: z.array(z.string()).optional(),
    has_many: z.array(z.string()).optional(),
    actions: z.array(action).optional(),
    policy: z
      .object({
        owner: z.string().optional(),
        public: z.array(action).optional(),
        scopes: actionMap(z.string()).optional(),
        approval: z.object({ store: modelApproval.optional(), update: modelApproval.optional() }).strict().optional(),
      })
      .strict()
      .optional(),
    events: actionMap(z.string()).optional(),
    soft_deletes: z.boolean().optional(),
    searchable: z.array(z.string()).optional(),
    ui: z.boolean().optional(),
    plural: z.string().optional(),
    on_delete: z.record(z.string(), z.enum(['cascade', 'restrict'])).optional(),
    contact: z.object({ name: z.string().optional(), email: z.string().optional(), phone: z.string().optional() }).strict().optional(),
    labels: z.object({ es: labelsSchema.optional(), en: labelsSchema.optional() }).strict().optional(),
  })
  .strict();

/** `public.routes` (P24-180): a method and the path as its routes file writes it, group prefixes of that file included. */
export const PUBLIC_ROUTE = /^(?:GET|POST|PUT|PATCH|DELETE|OPTIONS|ANY) \/[^\s]*$/;
/** `public.requests`: a FormRequest class name. */
export const PUBLIC_REQUEST = /^[A-Z][A-Za-z0-9]*Request$/;

/** A write route as its routes file writes it (with group prefixes): `POST /api/webhooks/stripe`. */
const WRITE_ROUTE = /^(?:POST|PUT|PATCH|DELETE|ANY) \/[^\s]*$/;

/** ISO 4217: three capital letters. */
const CURRENCY = /^[A-Z]{3}$/;

export const appSpecSchema = z
  .object({
    $schema: z.string().optional(),
    app: z.string(),
    framework: z.string().optional(),
    locales: z.array(z.enum(['es', 'en'])).optional(),
    naming: z.enum(['en', 'locale']).optional(),
    currency: z
      .object({ base: z.string().regex(CURRENCY), display: z.array(z.string().regex(CURRENCY)).max(20).optional() })
      .strict()
      .optional(),
    auth: z
      .object({
        sessions: z.boolean().optional(),
        api_tokens: z.union([z.literal(false), z.object({ scopes: z.array(z.string()) }).strict()]).optional(),
        verify_email: z.boolean().optional(),
        registration: z.enum(['open', 'invite', 'closed']).optional(),
      })
      .strict()
      .optional(),
    public: z
      .object({
        routes: z.array(z.string().regex(PUBLIC_ROUTE)).max(500).optional(),
        requests: z.array(z.string().regex(PUBLIC_REQUEST)).max(200).optional(),
      })
      .strict()
      .optional(),
    models: z.record(z.string(), modelSchema),
    // Each declaration is checked by @solobrand/actions (declarationProblems) and against the app below.
    actions: z.record(z.string(), z.unknown()).optional(),
    actions_exempt: z.record(z.string().regex(WRITE_ROUTE), z.string().trim().min(3).max(300)).optional(),
    // The bucket's key prefixes served to anyone (0.2.9): `servePublic` answers 404 outside them.
    storage: z.object({ public: z.array(z.string().min(2).max(200)).max(20) }).strict().optional(),
  })
  .strict();

export function formatPath(path: readonly (string | number)[]): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${part}]`;
    else out += out === '' ? part : `.${part}`;
  }
  return out === '' ? '$' : out;
}

function issue(path: readonly (string | number)[], key: GeneratorMessageKey, params: Record<string, string | number> = {}): SpecIssue {
  const p = formatPath(path);
  return { path: p, key, params, message: `${p}: ${renderMessage(key, params)}` };
}

/** zod's path, as the spec's paths are written (a symbol key never comes from JSON). */
const keys = (path: readonly PropertyKey[]): (string | number)[] => path.map((k) => (typeof k === 'number' ? k : String(k)));

function zodIssues(error: z.ZodError): SpecIssue[] {
  const out: SpecIssue[] = [];
  for (const i of error.issues) {
    const path = keys(i.path);
    switch (i.code) {
      case 'unrecognized_keys':
        for (const k of i.keys) out.push(issue([...path, k], 'generator.spec.unknown_key', { key: k }));
        break;
      case 'invalid_type':
        out.push(i.input === undefined ? issue(path, 'generator.spec.required') : issue(path, 'generator.spec.wrong_type', { expected: i.expected }));
        break;
      case 'invalid_value':
        out.push(issue(path, 'generator.spec.invalid_value', { options: i.values.map((v) => String(v)).join(', ') }));
        break;
      case 'invalid_union':
        out.push(issue(path, 'generator.spec.wrong_type', { expected: 'false or { "scopes": [...] }' }));
        break;
      default:
        out.push(issue(path, 'generator.spec.wrong_type', { expected: i.message }));
    }
  }
  return out;
}

function duplicates(list: readonly string[], path: readonly (string | number)[], out: SpecIssue[]): void {
  const seen = new Set<string>();
  list.forEach((v, i) => {
    if (seen.has(v)) out.push(issue([...path, i], 'generator.spec.duplicate', { value: v }));
    seen.add(v);
  });
}

function snakeOf(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

/** A public prefix (0.2.9): ends in `/`, nothing odd in it (the same rule as @solobrand/storage `publicPrefixes`). */
function badPublicPrefix(p: string): boolean {
  return !p.endsWith('/') || p.startsWith('/') || p.includes('..') || p.includes('//') || p.includes('\\') || p.includes('%') || /[\u0000-\u001f\u007f\s]/.test(p);
}

function semanticIssues(spec: AppSpec): SpecIssue[] {
  const out: SpecIssue[] = [];
  (spec.storage?.public ?? []).forEach((p, i) => {
    if (badPublicPrefix(p)) out.push(issue(['storage', 'public', i], 'generator.spec.public_prefix', { prefix: p }));
  });
  if (spec.storage?.public) duplicates(spec.storage.public, ['storage', 'public'], out);
  if (!APP_NAME.test(spec.app)) out.push(issue(['app'], 'generator.spec.app_name'));
  if (spec.locales) duplicates(spec.locales, ['locales'], out);
  if (spec.currency?.display) {
    duplicates(spec.currency.display, ['currency', 'display'], out);
    const at = spec.currency.display.indexOf(spec.currency.base);
    if (at !== -1) out.push(issue(['currency', 'display', at], 'generator.spec.currency_display_base'));
  }

  const tokens = spec.auth?.api_tokens;
  const scopes = tokens === undefined || tokens === false ? [] : tokens.scopes;
  scopes.forEach((s, i) => {
    if (!SCOPE_NAME.test(s)) out.push(issue(['auth', 'api_tokens', 'scopes', i], 'generator.spec.scope_name'));
  });
  duplicates(scopes, ['auth', 'api_tokens', 'scopes'], out);

  const names = Object.keys(spec.models);
  // No model is a valid app (what `sb new` writes; an app made of plugins): P24-177.
  const known = names.join(', ') || '-';

  // AUD-43: Windows and macOS file systems ignore case, so `UserProfile` and `Userprofile`
  // would write the same model, policy and factory files.
  const byLower = new Map<string, string>();
  for (const name of names) {
    const lower = name.toLowerCase();
    const first = byLower.get(lower);
    if (first !== undefined) out.push(issue(['models', name], 'generator.spec.model_case_collision', { name, other: first }));
    else byLower.set(lower, name);
  }

  for (const [name, model] of Object.entries(spec.models)) {
    const at = ['models', name];
    if (!MODEL_NAME.test(name)) out.push(issue(at, 'generator.spec.model_name'));
    else if (RESERVED_MODELS.some((r) => r.toLowerCase() === name.toLowerCase())) out.push(issue(at, 'generator.spec.reserved_name', { name }));
    const owner = model.policy?.owner;
    const belongs = model.belongs_to ?? [];
    const foreignKeys = new Map(belongs.map((b) => [`${snakeOf(b)}_id`, b]));

    const fieldNames = Object.keys(model.fields);
    for (const [field, fs] of Object.entries(model.fields)) {
      const fat = [...at, 'fields', field];
      if (!FIELD_NAME.test(field)) out.push(issue(fat, 'generator.spec.field_name'));
      else if (RESERVED_FIELDS.includes(field)) out.push(issue(fat, 'generator.spec.reserved_name', { name: field }));
      if ((RESERVED_COLUMNS as readonly string[]).includes(field)) out.push(issue(fat, 'generator.spec.reserved_field', { field }));
      if (owner !== undefined && field === owner) out.push(issue(fat, 'generator.spec.owner_declared', { field }));
      const fk = foreignKeys.get(field);
      if (fk !== undefined) out.push(issue(fat, 'generator.spec.foreign_key_field', { field, model: fk }));
      const parsed = parseFieldSpec(field, fs);
      if (!parsed.ok) for (const i of parsed.issues) out.push(issue(fat, i.key, i.params));
    }

    for (const rel of ['belongs_to', 'has_many'] as const) {
      const list = model[rel] ?? [];
      duplicates(list, [...at, rel], out);
      list.forEach((target, i) => {
        const allowed = target in spec.models || (rel === 'belongs_to' && target === USER_MODEL);
        if (!allowed) out.push(issue([...at, rel, i], 'generator.spec.unknown_model', { model: target, known }));
        else if (target === name) out.push(issue([...at, rel, i], 'generator.spec.self_relation'));
      });
    }

    if (model.actions) duplicates(model.actions, [...at, 'actions'], out);
    const actions: readonly ActionName[] = model.actions ?? ACTIONS;

    if (owner !== undefined && (!FIELD_NAME.test(owner) || RESERVED_FIELDS.includes(owner) || RESERVED_COLUMNS.some((c) => c === owner))) {
      out.push(issue([...at, 'policy', 'owner'], 'generator.spec.field_name'));
    }
    const pub = model.policy?.public ?? [];
    duplicates(pub, [...at, 'policy', 'public'], out);
    pub.forEach((a, i) => {
      if (!actions.includes(a)) out.push(issue([...at, 'policy', 'public', i], 'generator.spec.action_not_declared', { action: a }));
    });
    for (const [a, scope] of Object.entries(model.policy?.scopes ?? {}) as [ActionName, string][]) {
      const sat = [...at, 'policy', 'scopes', a];
      if (!actions.includes(a)) out.push(issue(sat, 'generator.spec.action_not_declared', { action: a }));
      if (!scopes.includes(scope)) out.push(issue(sat, 'generator.spec.unknown_scope', { scope }));
    }
    for (const a of Object.keys(model.policy?.approval ?? {}) as ActionName[]) {
      if (!actions.includes(a)) out.push(issue([...at, 'policy', 'approval', a], 'generator.spec.action_not_declared', { action: a }));
    }
    for (const [a, event] of Object.entries(model.events ?? {}) as [ActionName, string][]) {
      const eat = [...at, 'events', a];
      if (!actions.includes(a)) out.push(issue(eat, 'generator.spec.action_not_declared', { action: a }));
      if (!EVENT_NAME.test(event)) out.push(issue(eat, 'generator.spec.event_name'));
    }
    if (model.plural !== undefined && (!FIELD_NAME.test(model.plural) || RESERVED_FIELDS.includes(model.plural))) {
      out.push(issue([...at, 'plural'], 'generator.spec.plural_name'));
    }
    for (const parent of Object.keys(model.on_delete ?? {})) {
      if (!belongs.includes(parent)) out.push(issue([...at, 'on_delete', parent], 'generator.spec.on_delete_relation', { model: parent }));
    }
    const parsedFields = new Map<string, ParsedField>();
    for (const [field, fs] of Object.entries(model.fields)) {
      const parsed = parseFieldSpec(field, fs);
      if (parsed.ok) parsedFields.set(field, parsed.field);
    }
    for (const [l, labels] of Object.entries(model.labels ?? {})) {
      const lat = [...at, 'labels', l];
      const known = [...fieldNames, ...foreignKeys.keys()];
      for (const field of Object.keys(labels?.fields ?? {})) {
        if (!known.includes(field)) out.push(issue([...lat, 'fields', field], 'generator.spec.unknown_field', { field, model: name }));
      }
      for (const [field, values] of Object.entries(labels?.enum ?? {})) {
        const parsed = parsedFields.get(field);
        if (parsed === undefined || parsed.type !== 'enum') {
          out.push(issue([...lat, 'enum', field], 'generator.spec.unknown_field', { field, model: name }));
          continue;
        }
        for (const v of Object.keys(values)) {
          if (!parsed.values.includes(v)) out.push(issue([...lat, 'enum', field, v], 'generator.spec.label_enum_value', { field, value: v }));
        }
      }
    }
    for (const [part, field] of Object.entries(model.contact ?? {}) as [string, string][]) {
      if (!fieldNames.includes(field)) out.push(issue([...at, 'contact', part], 'generator.spec.unknown_field', { field, model: name }));
    }
    if (actions.includes('store')) {
      for (const f of parsedFields.values()) {
        if (f.readonly && !f.nullable && f.default === undefined) out.push(issue([...at, 'fields', f.name], 'generator.spec.readonly_required', { field: f.name }));
      }
    }
    const searchable = model.searchable ?? [];
    duplicates(searchable, [...at, 'searchable'], out);
    searchable.forEach((f, i) => {
      if (!fieldNames.includes(f)) out.push(issue([...at, 'searchable', i], 'generator.spec.unknown_field', { field: f, model: name }));
    });
  }
  return out;
}

/** An @solobrand/actions problem as a spec issue: its text (en) rides in `problem`, its key in `rule`. */
function actionIssue(path: readonly (string | number)[], key: string, params: Readonly<Record<string, string | number>>): SpecIssue {
  const template = actionsMessages.en[key] ?? key;
  const problem = template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
  return issue(path, 'generator.spec.action', { problem, rule: key });
}

/** `app.json` → `actions` (M6): each declaration, and what it names in the app (models, scopes, actions, routes). */
/** Two `who` alike: the same keys with the same values (order aside). */
function sameWho(a: unknown, b: unknown): boolean {
  const norm = (w: unknown): string => (typeof w === 'object' && w !== null ? JSON.stringify(Object.entries(w).sort(([x], [y]) => (x < y ? -1 : 1))) : String(w));
  return norm(a) === norm(b);
}

function actionIssues(spec: AppSpec, pluginActions: ReadonlyMap<string, unknown>): SpecIssue[] {
  const out: SpecIssue[] = [];
  const declared = spec.actions ?? {};
  const crud = crudActionIds(spec);
  const ids = new Set([...crud.keys(), ...Object.keys(declared)]);
  // undone_by may name an action a plugin of the app declares (`catalog.delete_product`), for the
  // same `who` (SB·6): whoever may do it may undo it. The contract test checks the whole catalog.
  const tokens = spec.auth?.api_tokens;
  const scopes = tokens === undefined || tokens === false ? [] : tokens.scopes;
  const routes = new Map<string, string>();
  for (const [id, raw] of Object.entries(declared)) {
    const at = ['actions', id];
    const problems = declarationProblems(id, raw);
    for (const p of problems) out.push(actionIssue([...at, ...p.path.split('.').slice(id.split('.').length)], p.key, p.params));
    if (problems.length > 0) continue;
    const a = raw as ActionSpec;
    if (a.public_credits !== undefined) out.push(issue([...at, 'public_credits'], 'generator.spec.action_public_credits'));
    if (crud.has(id)) out.push(issue(at, 'generator.spec.action_crud', { id }));
    const model = a.record === undefined ? undefined : spec.models[a.record];
    // A record of the app's own tables (not an app.json model) is loaded in its `load` hueco (0.2.5); only
    // who.owner needs a model, whose owner column the generated load filters by.
    if (a.record !== undefined && model === undefined && a.who.owner === true) out.push(issue([...at, 'record'], 'generator.spec.unknown_model', { model: a.record, known: Object.keys(spec.models).join(', ') || '-' }));
    if (a.who.owner === true && model !== undefined && model.policy?.owner === undefined) out.push(issue([...at, 'who', 'owner'], 'generator.spec.action_owner', { model: a.record ?? '' }));
    if (a.who.owner === true && a.who.buyer === true) out.push(issue([...at, 'who'], 'generator.spec.action_owner_buyer'));
    if (a.who.scope !== undefined && !scopes.includes(a.who.scope)) out.push(issue([...at, 'who', 'scope'], 'generator.spec.scope_unknown', { scope: a.who.scope }));
    if (a.undone_by !== UNDONE_NOTHING && a.undone_by !== UNDONE_IRREVERSIBLE && !ids.has(a.undone_by)) {
      if (!pluginActions.has(a.undone_by)) out.push(issue([...at, 'undone_by'], 'generator.spec.action_unknown', { id: a.undone_by }));
      else if (!sameWho(pluginActions.get(a.undone_by), a.who)) out.push(issue([...at, 'undone_by'], 'generator.spec.action_undo_who', { id: a.undone_by }));
    }
    if (a.route !== undefined) {
      const [method = '', path = ''] = a.route.split(' ');
      if (!path.startsWith('/api/')) out.push(issue([...at, 'route'], 'generator.spec.action_route_api'));
      // A buyer action's route is the buyers' (their own session, `middleware: ['buyer']`), and only theirs.
      const forBuyer = a.who.buyer === true && a.who.public !== true;
      if (forBuyer !== (path === '/api/buyer' || path.startsWith('/api/buyer/'))) out.push(issue([...at, 'route'], 'generator.spec.action_route_buyer'));
      if (a.record !== undefined && !path.split('/').includes(':id')) out.push(issue([...at, 'route'], 'generator.spec.action_route_id'));
      // `:id` is the record's (only with `record`); any other param is an input field the action declares.
      const loose = path.split('/').filter((seg) => seg.startsWith(':') && (seg === ':id' ? a.record === undefined : !/^:[a-z][a-zA-Z0-9_]*$/.test(seg) || a.input?.[seg.slice(1)] === undefined));
      if (loose.length > 0) out.push(issue([...at, 'route'], 'generator.spec.action_route_params', { param: loose.join(', ') }));
      const sig = `${method} ${path.replace(/:[^/]+/g, ':')}`;
      const other = routes.get(sig);
      if (other !== undefined) out.push(issue([...at, 'route'], 'generator.spec.action_route_taken', { other }));
      routes.set(sig, id);
    }
  }
  return out;
}

/** Keys that change an object's prototype when copied: found on the raw value, before zod drops them. */
const PROTO_KEYS = ['__proto__', 'constructor', 'prototype'];

function protoKeys(value: unknown, path: (string | number)[], out: SpecIssue[]): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => protoKeys(v, [...path, i], out));
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    if (PROTO_KEYS.includes(key)) out.push(issue([...path, key], 'generator.spec.reserved_name', { name: key }));
    else protoKeys((value as Record<string, unknown>)[key], [...path, key], out);
  }
}

/**
 * Every problem in an app.json value, with its path. Empty means valid. `pluginActions`: the actions
 * the app's plugins declare (plugins/<id>/plugin.json `actions`, id → its `who`), which an action's
 * `undone_by` may name when the `who` is the same; without them only the app's own actions count.
 */
export function validateSpec(json: unknown, options: { readonly pluginActions?: ReadonlyMap<string, unknown> } = {}): SpecIssue[] {
  const proto: SpecIssue[] = [];
  protoKeys(json, [], proto);
  if (proto.length > 0) return proto;
  const shape = appSpecSchema.safeParse(json, { reportInput: true });
  if (!shape.success) return zodIssues(shape.error);
  const semantic = semanticIssues(shape.data as AppSpec);
  // The actions name models, scopes and other actions: judged on an app whose models are sound.
  return semantic.length > 0 ? semantic : actionIssues(shape.data as AppSpec, options.pluginActions ?? new Map());
}

/** The `validation_failed` error parseSpec returns: `errors` maps each JSON path to message keys. */
export function specError(issues: readonly SpecIssue[]): AppError {
  // SEC-014: paths such as `__proto__` or `constructor` must be own keys, never the prototype or Object.
  const byPath = new Map<string, string[]>();
  for (const i of issues) {
    const list = byPath.get(i.path);
    if (list) list.push(i.key);
    else byPath.set(i.path, [i.key]);
  }
  const errors: Record<string, string[]> = {};
  for (const [path, keys] of byPath) Object.defineProperty(errors, path, { value: keys, enumerable: true, writable: true, configurable: true });
  const error = new AppError('validation_failed', 'generator.spec_invalid', { params: { count: issues.length }, errors });
  error.message = [renderMessage('generator.spec_invalid', { count: issues.length }), ...issues.map((i) => `  - ${i.message}`)].join('\n');
  return error;
}

/** Validates app.json (a parsed value, or its text) and says every problem with its path. */
/**
 * The paths of the keys an object of this JSON repeats (`actions`, `models.Booking.fields.name`). JSON.parse
 * keeps the last one in silence, so a merge that leaves two `actions` blocks would drop a whole block of
 * actions with app.json still «valid» (P6, 7.28). The text must already parse.
 */
export function duplicateJsonKeys(text: string): string[] {
  const out: string[] = [];
  type Frame = { readonly obj: boolean; readonly path: string; readonly keys: Set<string>; expectKey: boolean; last: string | null; index: number };
  const stack: Frame[] = [];
  const childPath = (): string => {
    const top = stack[stack.length - 1];
    if (top === undefined) return '';
    const seg = top.obj ? (top.last ?? '?') : `[${top.index}]`;
    return top.path === '' ? seg : top.obj ? `${top.path}.${seg}` : `${top.path}${seg}`;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const top = stack[stack.length - 1];
    if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') {
          s += text.slice(j, j + 2);
          j += 2;
        } else s += text[j++];
      }
      if (top !== undefined && top.obj && top.expectKey) {
        const key = JSON.parse(`"${s}"`) as string;
        if (top.keys.has(key)) out.push(top.path === '' ? key : `${top.path}.${key}`);
        top.keys.add(key);
        top.last = key;
        top.expectKey = false;
      }
      i = j;
    } else if (c === '{' || c === '[') {
      const path = childPath();
      stack.push({ obj: c === '{', path, keys: new Set(), expectKey: c === '{', last: null, index: 0 });
    } else if (c === '}' || c === ']') stack.pop();
    else if (c === ',' && top !== undefined) {
      if (top.obj) top.expectKey = true;
      else top.index++;
    }
  }
  return out;
}

export function parseSpec(json: unknown, options: { readonly pluginActions?: ReadonlyMap<string, unknown> } = {}): Result<AppSpec> {
  let value = json;
  if (typeof json === 'string') {
    try {
      value = JSON.parse(json) as unknown;
    } catch {
      return err(specError([issue([], 'generator.spec.not_json')]));
    }
    const repeated = duplicateJsonKeys(json);
    if (repeated.length > 0) return err(specError(repeated.map((key) => issue(key.split('.'), 'generator.spec.duplicate_key', { key }))));
  }
  const issues = validateSpec(value, options);
  if (issues.length > 0) return err(specError(issues));
  return ok(appSpecSchema.parse(value) as AppSpec);
}

/** The typed fields of a model (the spec must already be valid). */
export function modelFields(model: ModelSpec): ParsedField[] {
  return Object.entries(model.fields).map(([name, spec]) => {
    const parsed = parseFieldSpec(name, spec);
    if (!parsed.ok) throw specError(parsed.issues.map((i) => issue(['fields', name], i.key, i.params)));
    return parsed.field;
  });
}

/** Every model's typed fields, keyed by model name, in spec order. */
export function specFields(spec: AppSpec): Record<string, ParsedField[]> {
  const out: Record<string, ParsedField[]> = {};
  for (const [name, model] of Object.entries(spec.models)) out[name] = modelFields(model);
  return out;
}
