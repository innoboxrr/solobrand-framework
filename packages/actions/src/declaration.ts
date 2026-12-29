/**
 * A declaration's defaults and its problems (design §3.2 and §3.7.4). Problems never throw: each
 * is a translation key (messages.ts) with the path it is about, as `plugin.json` and `app.json`
 * report theirs.
 */
import type {
  ActionApproval,
  ActionAutonomy,
  ActionCredits,
  ActionDeclaration,
  ActionKind,
  ActionProblem,
  ActionRisk,
  ActionSpec,
  ActionSurface,
  Localized,
} from './contracts.js';
import { ACTION_APPROVALS, alwaysAsks, onlyGenerates } from './approval.js';
import { parseActionField } from './fields.js';
import { BINARY_TYPES, cookieNameProblem, MAX_ACTION_COOKIES, MAX_BINARY_BYTES } from './binary.js';

/** `<module>.<verb>_<noun>`: snake_case, English, at least one `_` after the module. */
export const ACTION_ID = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*\.[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
export const ACTION_SURFACES: readonly ActionSurface[] = ['ui', 'mcp', 'assistant', 'solobrand', 'flow'];
export const ACTION_RISKS: readonly ActionRisk[] = ['safe', 'review', 'confirm'];
export const ACTION_AUTONOMIES: readonly ActionAutonomy[] = ['manual', 'assisted', 'auto'];
export const ACTION_CREDITS: readonly ActionCredits[] = ['none', 'metered', 'fixed'];
export const ACTION_KINDS: readonly ActionKind[] = ['read', 'change'];
/** The most every public action of an app spends together in a UTC day (P24-331). Nothing raises it: not a plugin, not the owner. */
export const PUBLIC_DAILY_MAX = 300;
/** The most one run of a public action may hold. */
export const PUBLIC_PER_RUN_MAX = 5;
/** The services a visitor may reach: each takes the text as data to look with, never as a conversation with the model. */
export const PUBLIC_CREDIT_SERVICES: readonly string[] = ['ai.search', 'ai.recommend'];
/** Its route's body cap, in bytes. */
export const PUBLIC_BODY_MAX = 16 * 1024;
const PUBLIC_TEXT_MAX = 500;
const PUBLIC_FIELDS_MAX = 8;
export const UNDONE_NOTHING = 'nothing';
export const UNDONE_IRREVERSIBLE = 'irreversible';

const ROUTE = /^(GET|POST|PUT|PATCH|DELETE) \/[A-Za-z0-9_\-/:.{}]*$/;
const DOTTED = /^[a-z0-9_]+(?:[.:][a-z0-9_-]+)+$/;
/** A team permission: `<module>.<action>`; a plugin's module may carry `-` (`ai-search.manage`, plugin.json → permissions). */
const PERMISSION = /^[a-z0-9_]+(?:-[a-z0-9_]+)*(?:[.:][a-z0-9_-]+)+$/;
const SCOPE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
const MODEL = /^[A-Z][A-Za-z0-9]*$/;
const SERVICE = /^[a-z0-9_]+(?:\.[a-z0-9_]+)+$/;
const PLUGIN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){2,}$/;

type Issue = ActionProblem;
const issue = (path: string, key: string, params: Readonly<Record<string, string | number>> = {}): Issue => ({ path, key, params });

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isLocalized = (v: unknown): v is Localized => isRecord(v) && isText(v['es']) && isText(v['en']);

function defaultKind(spec: ActionSpec): ActionKind {
  if (spec.kind !== undefined) return spec.kind;
  return typeof spec.route === 'string' && spec.route.startsWith('GET ') ? 'read' : 'change';
}

function defaultAutonomy(spec: ActionSpec, kind: ActionKind): ActionAutonomy {
  if (spec.autonomy !== undefined) return spec.autonomy;
  if (spec.risk === 'confirm') return 'manual';
  if (kind === 'read' && (spec.credits ?? 'none') === 'none') return 'auto';
  return 'assisted';
}

/** The declaration with its defaults. Does not validate: run `declarationProblems` first. */
export function declare(id: string, spec: ActionSpec, plugin: string | null = null): ActionDeclaration {
  const kind = defaultKind(spec);
  return Object.freeze({
    id,
    label: spec.label,
    description: spec.description ?? null,
    kind,
    record: spec.record ?? null,
    input: spec.input ?? {},
    output: spec.output ?? null,
    who: spec.who,
    risk: spec.risk,
    autonomy: defaultAutonomy(spec, kind),
    undone_by: spec.undone_by,
    credits: spec.credits ?? 'none',
    services: spec.services ?? [],
    surfaces: spec.surfaces ?? ACTION_SURFACES,
    route: spec.route ?? null,
    events: spec.events ?? null,
    money: spec.money === true,
    status: spec.status ?? 200,
    middleware: spec.middleware ?? [],
    // A binary action's route takes exactly its file's cap.
    body_limit: spec.body_limit ?? spec.binary?.max_bytes ?? (spec.public_credits === undefined ? null : PUBLIC_BODY_MAX),
    cookies: spec.cookies ?? [],
    binary: spec.binary ?? null,
    public_credits: spec.public_credits ?? null,
    approval: spec.approval ?? null,
    plugin,
  });
}

function fieldProblems(path: string, fields: unknown, issues: Issue[]): void {
  if (fields === undefined) return;
  if (!isRecord(fields)) {
    issues.push(issue(path, 'actions.spec.fields'));
    return;
  }
  for (const [name, spec] of Object.entries(fields)) {
    if (typeof spec !== 'string') {
      issues.push(issue(`${path}.${name}`, 'actions.spec.field_type', { field: name, type: typeof spec }));
      continue;
    }
    const parsed = parseActionField(name, spec);
    if (!parsed.ok) for (const i of parsed.issues) issues.push(issue(`${path}.${name}`, i.key, i.params));
  }
}

/** `cookies` (P26-22-P6, SB·6): RFC 6265 tokens, never `__Host-`/`__Secure-`, never a framework cookie, at most 4. */
function cookieProblems(cookies: unknown, at: (k: string) => string, issues: Issue[]): void {
  if (cookies === undefined) return;
  if (!Array.isArray(cookies) || cookies.length === 0 || cookies.length > MAX_ACTION_COOKIES || new Set(cookies).size !== cookies.length) {
    issues.push(issue(at('cookies'), 'actions.spec.cookies', { max: MAX_ACTION_COOKIES }));
    return;
  }
  for (const name of cookies) {
    const key = cookieNameProblem(name);
    if (key !== null) issues.push(issue(at('cookies'), key, { name: String(name) }));
  }
}

/** The input fields whose type is `binary`. */
export function binaryFieldsOf(input: unknown): string[] {
  if (!isRecord(input)) return [];
  return Object.entries(input).filter(([, spec]) => typeof spec === 'string' && spec.split('|')[0]?.trim() === 'binary').map(([name]) => name);
}

/** `binary` (P26-22-P6, SB·6): one `binary` field, only `ui`, a body route, closed types, a cap, no secret field. */
function binaryProblems(spec: Readonly<Record<string, unknown>>, at: (k: string) => string, issues: Issue[]): void {
  const binary = spec['binary'];
  const fields = binaryFieldsOf(spec['input']);
  if (binary === undefined) {
    if (fields.length > 0) issues.push(issue(at('binary'), 'actions.spec.binary_missing'));
    return;
  }
  if (!isRecord(binary)) {
    issues.push(issue(at('binary'), 'actions.spec.binary'));
    return;
  }
  const types = binary['types'];
  if (!Array.isArray(types) || types.length === 0 || new Set(types).size !== types.length) issues.push(issue(at('binary.types'), 'actions.spec.binary_types', { allowed: BINARY_TYPES.join(', ') }));
  else for (const t of types) if (typeof t !== 'string' || !BINARY_TYPES.includes(t)) issues.push(issue(at('binary.types'), 'actions.spec.binary_type', { type: String(t), allowed: BINARY_TYPES.join(', ') }));
  const max = binary['max_bytes'];
  if (!(typeof max === 'number' && Number.isInteger(max) && max >= 1 && max <= MAX_BINARY_BYTES)) issues.push(issue(at('binary.max_bytes'), 'actions.spec.binary_max', { max: MAX_BINARY_BYTES }));
  for (const k of Object.keys(binary)) if (k !== 'types' && k !== 'max_bytes') issues.push(issue(at(`binary.${k}`), 'actions.spec.unknown_key', { key: k }));
  if (fields.length !== 1) issues.push(issue(at('input'), 'actions.spec.binary_field'));
  const surfaces = spec['surfaces'];
  if (!(Array.isArray(surfaces) && surfaces.length === 1 && surfaces[0] === 'ui')) issues.push(issue(at('surfaces'), 'actions.spec.binary_ui'));
  const route = spec['route'];
  if (!(typeof route === 'string' && /^(POST|PUT) /.test(route))) issues.push(issue(at('route'), 'actions.spec.binary_route'));
  if (spec['body_limit'] !== undefined) issues.push(issue(at('body_limit'), 'actions.spec.binary_body_limit'));
  // Nobody opens an anonymous upload of up to 16 MiB (SB·6).
  const who = spec['who'];
  if (isRecord(who) && who['public'] === true) issues.push(issue(at('who.public'), 'actions.spec.binary_public'));
  // Its other fields travel in the query string, which logs keep: a secret never goes there.
  const input = spec['input'];
  if (isRecord(input)) {
    for (const [name, field] of Object.entries(input)) {
      if (typeof field === 'string' && field.split('|').some((m) => m.trim() === 'secret')) issues.push(issue(at(`input.${name}`), 'actions.spec.binary_secret', { field: name }));
    }
  }
}

const PUBLIC_INPUT_TYPES = new Set(['string', 'text', 'enum', 'integer', 'int', 'boolean', 'bool', 'money', 'date', 'id']);
/** Nothing about a person fits in these: no e-mail, no phone, no free `json`. */
const PUBLIC_OUTPUT_TYPES = new Set([...PUBLIC_INPUT_TYPES, 'url', 'datetime']);

/** `public_credits` (P24-331, SB·6): a visitor's read on the screen, with a limit of its own, short text in and nothing about people out. */
function publicCreditProblems(spec: Readonly<Record<string, unknown>>, at: (k: string) => string, issues: Issue[]): void {
  const credits = spec['public_credits'];
  if (credits === undefined) return;
  const whole = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1 && v <= max;
  const say = (k: string, key: string, params: Readonly<Record<string, string | number>> = {}): void => void issues.push(issue(at(k), `actions.spec.public_${key}`, params));
  if (!isRecord(credits) || Object.keys(credits).some((k) => k !== 'daily' && k !== 'per_run') || !whole(credits['daily'], PUBLIC_DAILY_MAX) || !whole(credits['per_run'], PUBLIC_PER_RUN_MAX) || credits['per_run'] > credits['daily']) {
    say('public_credits', 'credits', { daily: PUBLIC_DAILY_MAX, per_run: PUBLIC_PER_RUN_MAX });
  }
  const who = spec['who'];
  if (!isRecord(who) || who['public'] !== true || Object.keys(who).length !== 1) say('who', 'who');
  if (spec['kind'] !== 'read' || spec['risk'] !== 'safe' || spec['undone_by'] !== UNDONE_NOTHING) say('kind', 'read');
  for (const k of ['record', 'events', 'cookies', 'binary', 'money']) if (spec[k] !== undefined && spec[k] !== false) say(k, 'plain', { key: k });
  const surfaces = spec['surfaces'];
  if (!(Array.isArray(surfaces) && surfaces.length === 1 && surfaces[0] === 'ui')) say('surfaces', 'ui');
  const route = spec['route'];
  if (!(typeof route === 'string' && route.startsWith('POST /api/public/'))) say('route', 'route');
  const services = spec['services'];
  if (!Array.isArray(services) || services.length === 0 || services.some((s) => !PUBLIC_CREDIT_SERVICES.includes(s as string))) say('services', 'services', { allowed: PUBLIC_CREDIT_SERVICES.join(', ') });
  const middleware = spec['middleware'];
  if (!(Array.isArray(middleware) && middleware.some((m) => typeof m === 'string' && m.startsWith('limit:')))) say('middleware', 'limit');
  const body = spec['body_limit'];
  if (typeof body === 'number' && body > PUBLIC_BODY_MAX) say('body_limit', 'body', { max: PUBLIC_BODY_MAX });

  const tokensOf = (field: unknown): string[] => (typeof field === 'string' ? field.split('|').map((m) => m.trim()) : ['']);
  const typeOf = (field: unknown): string => (tokensOf(field)[0] ?? '').split(':')[0] ?? '';
  const input = isRecord(spec['input']) ? Object.entries(spec['input']) : [];
  if (input.length > PUBLIC_FIELDS_MAX) say('input', 'input_fields', { max: PUBLIC_FIELDS_MAX });
  for (const [name, field] of input) {
    const tokens = tokensOf(field);
    const type = typeOf(field);
    const max = Number(tokens.find((m) => m.startsWith('max:'))?.slice(4));
    const short = (type !== 'string' && type !== 'text') || (max >= 1 && max <= PUBLIC_TEXT_MAX);
    if (!PUBLIC_INPUT_TYPES.has(type) || tokens.includes('secret') || !short) say(`input.${name}`, 'input', { field: name, max: PUBLIC_TEXT_MAX, allowed: [...PUBLIC_INPUT_TYPES].join(', ') });
  }
  const output = isRecord(spec['output']) ? Object.entries(spec['output']) : [];
  if (output.length === 0) say('output', 'output_missing');
  for (const [name, field] of output) if (!PUBLIC_OUTPUT_TYPES.has(typeOf(field)) || tokensOf(field).includes('secret')) say(`output.${name}`, 'output', { field: name, allowed: [...PUBLIC_OUTPUT_TYPES].join(', ') });
}

/**
 * Everything wrong with one declaration, as written (`spec` is untrusted JSON). Cross-references
 * (`undone_by` naming an action that exists, duplicate ids) are `catalogProblems`.
 */
export function declarationProblems(id: string, spec: unknown): ActionProblem[] {
  const issues: Issue[] = [];
  if (!ACTION_ID.test(id)) issues.push(issue(id, 'actions.spec.id', { id }));
  if (!isRecord(spec)) return [...issues, issue(id, 'actions.spec.not_object')];
  const at = (k: string): string => `${id}.${k}`;

  if (!isLocalized(spec['label'])) issues.push(issue(at('label'), 'actions.spec.label'));
  if (spec['description'] !== undefined && !isLocalized(spec['description'])) issues.push(issue(at('description'), 'actions.spec.label'));

  const kind = spec['kind'];
  if (kind !== undefined && !ACTION_KINDS.includes(kind as ActionKind)) issues.push(issue(at('kind'), 'actions.spec.enum', { value: String(kind), allowed: ACTION_KINDS.join(', ') }));
  const risk = spec['risk'];
  if (!ACTION_RISKS.includes(risk as ActionRisk)) issues.push(issue(at('risk'), 'actions.spec.enum', { value: String(risk), allowed: ACTION_RISKS.join(', ') }));
  const autonomy = spec['autonomy'];
  if (autonomy !== undefined && !ACTION_AUTONOMIES.includes(autonomy as ActionAutonomy)) issues.push(issue(at('autonomy'), 'actions.spec.enum', { value: String(autonomy), allowed: ACTION_AUTONOMIES.join(', ') }));
  const credits = spec['credits'] ?? 'none';
  if (!ACTION_CREDITS.includes(credits as ActionCredits)) issues.push(issue(at('credits'), 'actions.spec.enum', { value: String(credits), allowed: ACTION_CREDITS.join(', ') }));

  const record = spec['record'];
  if (record !== undefined && !(typeof record === 'string' && MODEL.test(record))) issues.push(issue(at('record'), 'actions.spec.record'));

  fieldProblems(at('input'), spec['input'], issues);
  fieldProblems(at('output'), spec['output'], issues);
  if (record !== undefined && isRecord(spec['input']) && 'id' in spec['input']) issues.push(issue(at('input.id'), 'actions.spec.record_id'));

  // who: closed by default, and something must be granted (a declaration that nobody can run is a mistake).
  const who = spec['who'];
  if (!isRecord(who)) issues.push(issue(at('who'), 'actions.spec.who'));
  else {
    const grants = ['user', 'owner', 'permission', 'scope', 'public', 'buyer'].filter((k) => who[k] !== undefined && who[k] !== false);
    for (const k of Object.keys(who)) if (!['user', 'owner', 'permission', 'scope', 'public', 'buyer'].includes(k)) issues.push(issue(at(`who.${k}`), 'actions.spec.who_key', { key: k }));
    if (grants.length === 0) issues.push(issue(at('who'), 'actions.spec.who'));
    for (const k of ['user', 'owner', 'public', 'buyer']) if (who[k] !== undefined && typeof who[k] !== 'boolean') issues.push(issue(at(`who.${k}`), 'actions.spec.who_flag', { key: k }));
    if (who['permission'] !== undefined && !(typeof who['permission'] === 'string' && PERMISSION.test(who['permission']))) issues.push(issue(at('who.permission'), 'actions.spec.permission'));
    if (who['scope'] !== undefined && !(typeof who['scope'] === 'string' && SCOPE.test(who['scope']))) issues.push(issue(at('who.scope'), 'actions.spec.scope'));
    if (who['owner'] === true && record === undefined) issues.push(issue(at('who.owner'), 'actions.spec.owner_record'));
    if (who['public'] === true && who['owner'] === true) issues.push(issue(at('who'), 'actions.spec.public_owner'));
  }

  // undo: a change says how it is undone, or that it cannot be (and then a human confirms it).
  const undone = spec['undone_by'];
  const effectiveKind = kind ?? (typeof spec['route'] === 'string' && spec['route'].startsWith('GET ') ? 'read' : 'change');
  if (typeof undone !== 'string' || !(undone === UNDONE_NOTHING || undone === UNDONE_IRREVERSIBLE || ACTION_ID.test(undone))) issues.push(issue(at('undone_by'), 'actions.spec.undone_by'));
  else if (undone === UNDONE_NOTHING && effectiveKind === 'change') issues.push(issue(at('undone_by'), 'actions.spec.undone_change'));
  if (undone === UNDONE_IRREVERSIBLE && risk !== 'confirm') issues.push(issue(at('risk'), 'actions.spec.irreversible_confirm'));
  if (spec['money'] !== undefined && typeof spec['money'] !== 'boolean') issues.push(issue(at('money'), 'actions.spec.who_flag', { key: 'money' }));
  if (spec['money'] === true && risk !== 'confirm') issues.push(issue(at('risk'), 'actions.spec.money_confirm'));
  if (risk === 'confirm' && autonomy === 'auto') issues.push(issue(at('autonomy'), 'actions.spec.confirm_auto'));

  // credits: «if something costs us, it is charged in credits» — and only what is declared may cost.
  const services = spec['services'];
  if (services !== undefined && !(Array.isArray(services) && services.every((s) => typeof s === 'string' && SERVICE.test(s)))) issues.push(issue(at('services'), 'actions.spec.services'));
  const hasServices = Array.isArray(services) && services.length > 0;
  if (credits !== 'none' && !hasServices) issues.push(issue(at('services'), 'actions.spec.credits_services'));
  if (credits === 'none' && hasServices) issues.push(issue(at('credits'), 'actions.spec.services_credits'));

  const surfaces = spec['surfaces'];
  if (surfaces !== undefined) {
    if (!Array.isArray(surfaces) || surfaces.length === 0 || new Set(surfaces).size !== surfaces.length || !surfaces.every((s) => ACTION_SURFACES.includes(s as ActionSurface))) {
      issues.push(issue(at('surfaces'), 'actions.spec.surfaces', { allowed: ACTION_SURFACES.join(', ') }));
    }
  }

  const route = spec['route'];
  if (route !== undefined && !(typeof route === 'string' && ROUTE.test(route))) issues.push(issue(at('route'), 'actions.spec.route'));
  const events = spec['events'];
  if (events !== undefined && !(typeof events === 'string' && DOTTED.test(events))) issues.push(issue(at('events'), 'actions.spec.events'));
  const status = spec['status'];
  if (status !== undefined && status !== 200 && status !== 201 && status !== 202 && status !== 204) issues.push(issue(at('status'), 'actions.spec.status'));
  const bodyLimit = spec['body_limit'];
  if (bodyLimit !== undefined && !(typeof bodyLimit === 'number' && Number.isInteger(bodyLimit) && bodyLimit >= 1 && bodyLimit <= 64 * 1024 * 1024)) issues.push(issue(at('body_limit'), 'actions.spec.body_limit'));
  const middleware = spec['middleware'];
  if (middleware !== undefined && !(Array.isArray(middleware) && middleware.length <= 8 && new Set(middleware).size === middleware.length && middleware.every((m) => typeof m === 'string' && /^[a-z][a-z0-9._:-]{0,63}$/.test(m)))) {
    issues.push(issue(at('middleware'), 'actions.spec.middleware'));
  }

  const approval = spec['approval'];
  if (approval !== undefined && !ACTION_APPROVALS.includes(approval as ActionApproval)) issues.push(issue(at('approval'), 'actions.spec.enum', { value: String(approval), allowed: ACTION_APPROVALS.join(', ') }));
  else if (approval === 'none' && alwaysAsks({ id, money: spec['money'] === true, risk: risk as ActionRisk, undone_by: String(undone) })) issues.push(issue(at('approval'), 'actions.spec.approval_none'));
  else if (approval === 'generates' && !onlyGenerates({ id, money: spec['money'] === true, credits: (spec['credits'] ?? 'none') as ActionCredits, services: Array.isArray(spec['services']) ? spec['services'].map(String) : [] })) {
    issues.push(issue(at('approval'), 'actions.spec.approval_generates'));
  }

  cookieProblems(spec['cookies'], at, issues);
  binaryProblems(spec, at, issues);
  publicCreditProblems(spec, at, issues);

  for (const k of Object.keys(spec)) {
    if (!['label', 'description', 'kind', 'record', 'input', 'output', 'who', 'risk', 'autonomy', 'undone_by', 'credits', 'services', 'surfaces', 'route', 'events', 'money', 'status', 'middleware', 'body_limit', 'cookies', 'binary', 'public_credits', 'approval'].includes(k)) {
      issues.push(issue(at(k), 'actions.spec.unknown_key', { key: k }));
    }
  }
  return issues;
}

/** Problems across a whole catalog: duplicate ids, `undone_by` naming an action that does not exist, a plugin id. */
export function catalogProblems(declarations: readonly ActionDeclaration[]): ActionProblem[] {
  const issues: Issue[] = [];
  const ids = new Set<string>();
  for (const d of declarations) {
    if (ids.has(d.id)) issues.push(issue(d.id, 'actions.spec.duplicate', { id: d.id }));
    ids.add(d.id);
    if (d.plugin !== null && !PLUGIN.test(d.plugin)) issues.push(issue(d.id, 'actions.spec.plugin', { plugin: d.plugin }));
  }
  for (const d of declarations) {
    if (d.undone_by !== UNDONE_NOTHING && d.undone_by !== UNDONE_IRREVERSIBLE && !ids.has(d.undone_by)) {
      issues.push(issue(`${d.id}.undone_by`, 'actions.spec.undone_unknown', { id: d.undone_by }));
    }
  }
  return issues;
}
