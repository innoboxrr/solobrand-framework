/**
 * Default scopes for the actions of an app (P26-22-F2). An assistant only sees actions whose `scope`
 * the app declares: without one there is no OAuth, no tool, and the app's MCP opens onto nothing.
 * `declareScopes` WRITES `<module>:read` / `<module>:write` in app.json, where a person reads and
 * changes them; nothing is implied at run time.
 *
 * A scope limits a key, never a person: the action's own `who` still decides. It is left out, and told
 * with its reason, wherever writing one would do more than that or a person should decide:
 *
 *   access    the team, its roles, passwords, keys
 *   money     payments, refunds, prices, subscriptions, or an action declared `money`
 *   personal  people's data (a model with an e-mail or a phone, buyers, contacts, addresses), or any
 *             input or output field declared `secret`
 *   outbound  it reaches people outside the app: a service that sends mail, messages or posts
 *   buyer     an action for the app's buyers (`who.buyer`)
 *   grants    a CRUD action nobody is granted yet: on a model with no owner a scope would open it to
 *             every signed-in user, not just to keys
 *   undo      an action undone by a plugin's, which must keep the same `who`
 */
import type { ActionSpec } from '@solobrand/actions';
import type { ActionName, AppSpec } from '../contracts.js';
import { crudActionIds } from '../pieces/backend/action-ids.js';

export type ScopeAsideReason = 'access' | 'money' | 'personal' | 'outbound' | 'buyer' | 'grants' | 'undo';

export interface ScopePlan {
  /** app.json with the scopes written, every other byte kept. The same text when there is nothing to add. */
  readonly text: string;
  readonly added: readonly { readonly id: string; readonly scope: string }[];
  readonly aside: readonly { readonly id: string; readonly reason: ScopeAsideReason }[];
}

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));
const ACCESS = words('access account accounts admin admins auth invitation invitations invite key keys login member members password passwords permission permissions role roles secret secrets security session sessions team teams token tokens user users');
const MONEY = words('balance balances billing cash charge charges checkout coupon coupons credit credits discount discounts gift gifts invoice invoices pay payment payments payout payouts price prices refund refunds subscription subscriptions tax taxes wallet wallets');
const PERSONAL = words('address addresses buyer buyers client clients contact contacts customer customers employee employees guest guests lead leads patient patients person people student students subscriber subscribers');

const tokens = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[._]/);

function byName(name: string): ScopeAsideReason | null {
  const all = tokens(name);
  if (all.some((w) => ACCESS.has(w))) return 'access';
  if (all.some((w) => MONEY.has(w))) return 'money';
  return all.some((w) => PERSONAL.has(w)) ? 'personal' : null;
}

const isSecret = (field: unknown): boolean => typeof field === 'string' && field.split('|').some((part) => part.trim() === 'secret');

/** A model that holds people's data, whatever its name. */
function isPersonal(spec: AppSpec, model: string): boolean {
  const m = spec.models[model];
  if (m === undefined) return false;
  return m.contact !== undefined || Object.values(m.fields).some(isSecret) || Object.entries(m.fields).some(([name, field]) => /^(?:email|phone)\b/.test(field) || tokens(name).some((w) => w === 'email' || w === 'phone' || w === 'whatsapp'));
}

/** What the declaration itself says, whatever the action is called (SB·6). */
function byDeclaration(a: ActionSpec): ScopeAsideReason | null {
  if (a.money === true) return 'money';
  if ([...Object.values(a.input ?? {}), ...Object.values(a.output ?? {})].some(isSecret)) return 'personal';
  return a.services?.some((s) => /^(?:mail|identity|social|sms|whatsapp|messages?)(?:\.|$)/.test(s)) === true ? 'outbound' : null;
}

/** What `declareScopes` would add and what it leaves to a person, for a VALID spec. */
function plan(spec: AppSpec): { added: { id: string; scope: string; path: readonly string[] }[]; aside: { id: string; reason: ScopeAsideReason }[] } {
  const added: { id: string; scope: string; path: readonly string[] }[] = [];
  const aside: { id: string; reason: ScopeAsideReason }[] = [];
  const crud = crudActionIds(spec);
  const scopeOf = (id: string, read: boolean): string => `${id.slice(0, id.indexOf('.'))}:${read ? 'read' : 'write'}`;

  for (const [id, { model, action }] of crud) {
    const policy = spec.models[model]?.policy ?? {};
    if (policy.public?.includes(action) === true || policy.scopes?.[action] !== undefined) continue;
    const reason = byName(id) ?? byName(model) ?? (isPersonal(spec, model) ? 'personal' : policy.owner === undefined ? 'grants' : null);
    if (reason !== null) aside.push({ id, reason });
    else added.push({ id, scope: scopeOf(id, action === 'index' || action === 'show'), path: ['models', model, 'policy', 'scopes', action satisfies ActionName] });
  }

  for (const [id, a] of Object.entries(spec.actions ?? {})) {
    // Already decided: a scope, kept from assistants, or open to anyone.
    if (a.who.scope !== undefined || a.who.public === true || (a.surfaces !== undefined && !a.surfaces.includes('mcp'))) continue;
    const own = a.undone_by === 'nothing' || a.undone_by === 'irreversible' || crud.has(a.undone_by) || spec.actions?.[a.undone_by] !== undefined;
    const reason = a.who.buyer === true ? 'buyer' : byDeclaration(a) ?? byName(id) ?? (a.record === undefined ? null : byName(a.record) ?? (isPersonal(spec, a.record) ? 'personal' : null)) ?? (own ? null : 'undo');
    if (reason !== null) aside.push({ id, reason });
    else added.push({ id, scope: scopeOf(id, (a.kind ?? (a.route?.startsWith('GET ') === true ? 'read' : 'change')) === 'read'), path: ['actions', id, 'who', 'scope'] });
  }
  return { added, aside };
}

/** The actions `declareScopes` would give a scope: today no key and no assistant can see them. */
export function unscopedActions(spec: AppSpec): string[] {
  return plan(spec).added.map((a) => a.id);
}

/**
 * The default scopes, written into the text of a VALID app.json (the caller checks it: `parseSpec`).
 * An action that already has a scope, and any scope already declared, stay as they are.
 */
export function declareScopes(text: string): ScopePlan {
  const spec = JSON.parse(text) as AppSpec;
  const { added, aside } = plan(spec);
  if (added.length === 0) return { text, added, aside };
  let next = text;
  for (const a of added) next = setIn(next, a.path, a.scope);
  const declared = spec.auth?.api_tokens === undefined || spec.auth.api_tokens === false ? [] : spec.auth.api_tokens.scopes;
  next = setIn(next, ['auth', 'api_tokens'], { scopes: [...new Set([...declared, ...added.map((a) => a.scope)])] });
  return { text: next, added: added.map(({ id, scope }) => ({ id, scope })), aside };
}

// ── Editing JSON in place ──────────────────────────────────────────────

interface Member {
  readonly key: string;
  readonly keyAt: number;
  readonly from: number;
  readonly to: number;
}

const skip = (text: string, at: number): number => {
  while (/\s/.test(text.charAt(at))) at++;
  return at;
};

function endOfString(text: string, at: number): number {
  for (at++; text.charAt(at) !== '"'; at++) if (text.charAt(at) === '\\') at++;
  return at + 1;
}

/** Where the value that starts at `at` ends. `text` is already known to be JSON. */
function endOfValue(text: string, at: number): number {
  const c = text.charAt(at);
  if (c === '"') return endOfString(text, at);
  if (c !== '{' && c !== '[') return at + (/^[^\s,\]}]+/.exec(text.slice(at))?.[0].length ?? 0);
  for (let depth = 0; ; ) {
    const d = text.charAt(at);
    if (d === '"') {
      at = endOfString(text, at);
      continue;
    }
    if (d === '{' || d === '[') depth++;
    if (d === '}' || d === ']') depth--;
    at++;
    if (depth === 0) return at;
  }
}

function membersOf(text: string, at: number): Member[] {
  const out: Member[] = [];
  for (let i = skip(text, at + 1); text.charAt(i) !== '}'; ) {
    const end = endOfString(text, i);
    const from = skip(text, skip(text, end) + 1);
    const to = endOfValue(text, from);
    out.push({ key: JSON.parse(text.slice(i, end)) as string, keyAt: i, from, to });
    i = skip(text, to);
    if (text.charAt(i) === ',') i = skip(text, i + 1);
  }
  return out;
}

/** `{ "a": 1, "b": ["x"] }`, on one line with spaces, as app.json writes its small objects. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (typeof value === 'object' && value !== null) return `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`).join(', ')} }`;
  return JSON.stringify(value);
}

/** Sets one value by its path, adding the members it lacks after the last one, laid out as its neighbours. */
function setIn(text: string, path: readonly string[], value: unknown): string {
  let at = skip(text, 0);
  for (const [depth, key] of path.entries()) {
    const members = membersOf(text, at);
    const found = members.find((m) => m.key === key);
    const last = depth === path.length - 1;
    if (found !== undefined) {
      if (last) return text.slice(0, found.from) + inline(value) + text.slice(found.to);
      at = found.from;
      continue;
    }
    const rest = path.slice(depth + 1).reduceRight<unknown>((v, k) => ({ [k]: v }), value);
    const member = `${JSON.stringify(key)}: ${inline(rest)}`;
    const before = members.at(-1);
    if (before === undefined) return `${text.slice(0, at)}{ ${member} }${text.slice(endOfValue(text, at))}`;
    // The space before the last key: a line break and its indent, or a blank on one line.
    const lead = /\s*$/.exec(text.slice(at + 1, before.keyAt))?.[0] ?? ' ';
    return `${text.slice(0, before.to)},${lead === '' ? ' ' : lead}${member}${text.slice(before.to)}`;
  }
  return text;
}
