/**
 * What an automation is (P26-22-F2, piece 4): when this happens, run that action with these values.
 * A definition is data, checked whole when it is saved and again when it runs: no code, no
 * expressions, only values and `{{places}}` of the event, which the action then validates like
 * anyone else's input.
 */
import { isSecretKey } from '@solobrand/core';
import type { ActionDeclaration } from '../contracts.js';
import { ACTION_ID } from '../declaration.js';
import { parseActionFields } from '../fields.js';
import { secretFieldsOf } from '../redact.js';

export type Primitive = string | number | boolean | null;

export type AutomationTrigger =
  /** An event of the app (`booking.created`). */
  | { readonly type: 'event'; readonly event: string }
  /** Once an hour, or once a day from that hour on (UTC). */
  | { readonly type: 'schedule'; readonly every: 'hourly' | 'daily'; readonly hour?: number };

export const CONDITION_OPS = ['eq', 'neq', 'gt', 'lt', 'contains'] as const;
export interface AutomationCondition {
  /** A place of the event: `data.status`, `contact.email`. */
  readonly field: string;
  readonly op: (typeof CONDITION_OPS)[number];
  readonly value: Primitive;
}

export interface AutomationDefinition {
  readonly name: string;
  readonly trigger: AutomationTrigger;
  /** All of them must hold. */
  readonly when: readonly AutomationCondition[];
  readonly action: string;
  /** Field → a value, or a text with `{{data.customer_name}}`. The record's `id` is one of them. */
  readonly input: Readonly<Record<string, Primitive>>;
}

/** An event the app may emit, and the places of it a definition can name. */
export interface AutomationEvent {
  readonly event: string;
  /** `data.id`, `contact.email`…: what the screen offers. Any place of `data` can be named, offered or not. */
  readonly places: readonly string[];
}

/** What fired: what `{{places}}` read. */
export interface Fired {
  readonly event: { readonly type: string; readonly id: string; readonly at: string };
  readonly data: Readonly<Record<string, unknown>>;
  readonly contact: Readonly<Record<string, unknown>>;
}

export const MAX_CONDITIONS = 5;
const MAX_VALUE = 4000;
const EVENT = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)+$/;
const PLACE = /^(?:data(?:\.[A-Za-z0-9_]{1,64}){1,4}|contact\.(?:email|name|phone)|event\.(?:id|type|at))$/;
const HOLE = /\{\{([^{}]*)\}\}/g;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPrimitive = (v: unknown): v is Primitive => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= MAX_VALUE);
const holesOf = (text: string): string[] => [...text.matchAll(HOLE)].map((m) => (m[1] ?? '').trim());

export interface Known {
  /** The actions this person may automate (`automatable`), by id. */
  readonly actions: ReadonlyMap<string, ActionDeclaration>;
  readonly events: ReadonlySet<string>;
}

export type Fields = Record<string, string[]>;

/** The definition, or what is wrong with each field (message keys). */
export function parseDefinition(raw: Readonly<Record<string, unknown>>, known: Known): { readonly ok: true; readonly definition: AutomationDefinition } | { readonly ok: false; readonly fields: Fields } {
  const fields: Fields = {};
  const bad = (field: string, key: string): void => void (fields[field] ??= []).push(`actions.automations.${key}`);

  const name = typeof raw['name'] === 'string' ? raw['name'].trim() : '';
  if (name === '' || name.length > 120) bad('name', 'name');

  let trigger: AutomationTrigger | null = null;
  const t = raw['trigger'];
  if (isRecord(t) && t['type'] === 'event') {
    if (typeof t['event'] === 'string' && EVENT.test(t['event']) && known.events.has(t['event'])) trigger = { type: 'event', event: t['event'] };
    else bad('trigger', 'event');
  } else if (isRecord(t) && t['type'] === 'schedule' && t['every'] === 'hourly') trigger = { type: 'schedule', every: 'hourly' };
  else if (isRecord(t) && t['type'] === 'schedule' && t['every'] === 'daily' && Number.isInteger(t['hour']) && Number(t['hour']) >= 0 && Number(t['hour']) <= 23) trigger = { type: 'schedule', every: 'daily', hour: Number(t['hour']) };
  else bad('trigger', 'trigger');

  const when: AutomationCondition[] = [];
  const conditions = raw['when'] ?? [];
  if (!Array.isArray(conditions) || conditions.length > MAX_CONDITIONS || (conditions.length > 0 && trigger?.type === 'schedule')) bad('when', 'when');
  else {
    for (const c of conditions as unknown[]) {
      if (isRecord(c) && typeof c['field'] === 'string' && PLACE.test(c['field']) && (CONDITION_OPS as readonly unknown[]).includes(c['op']) && isPrimitive(c['value'])) when.push({ field: c['field'], op: c['op'] as AutomationCondition['op'], value: c['value'] });
      else bad('when', 'when');
    }
  }

  const action = typeof raw['action'] === 'string' && ACTION_ID.test(raw['action']) ? known.actions.get(raw['action']) : undefined;
  if (action === undefined) bad('action', 'action');

  const input: Record<string, Primitive> = {};
  const given = raw['input'] ?? {};
  if (!isRecord(given)) bad('input', 'input');
  else {
    const allowed = new Set([...Object.keys(action?.input ?? {}), ...(action !== undefined && action.record !== null ? ['id'] : [])]);
    const secrets = action === undefined ? new Set<string>() : secretFieldsOf(action);
    for (const [k, v] of Object.entries(given)) {
      if (action !== undefined && !allowed.has(k)) bad(`input.${k}`, 'unknown_field');
      // A definition is kept and shown: a secret does not belong in it.
      else if (secrets.has(k) || isSecretKey(k)) bad(`input.${k}`, 'secret');
      else if (!isPrimitive(v)) bad(`input.${k}`, 'input');
      else if (typeof v === 'string' && holesOf(v).some((p) => !PLACE.test(p) || (trigger?.type === 'schedule' && !p.startsWith('event.')))) bad(`input.${k}`, 'place');
      else Object.defineProperty(input, k, { value: v, enumerable: true });
    }
    const has = (k: string): boolean => Object.prototype.hasOwnProperty.call(given, k);
    if (action !== undefined && action.record !== null && !has('id')) bad('input.id', 'record');
    for (const f of parseActionFields(action?.input ?? {})) if (!has(f.name) && f.rules[0] === 'required') bad(`input.${f.name}`, 'required');
  }

  if (Object.keys(fields).length > 0 || trigger === null || action === undefined) return { ok: false, fields };
  return { ok: true, definition: { name, trigger, when, action: action.id, input } };
}

/** The value at a place, own properties only; undefined when there is none. */
export function read(fired: Fired, place: string): unknown {
  let at: unknown = fired;
  for (const key of place.split('.')) {
    if (!isRecord(at) || !Object.prototype.hasOwnProperty.call(at, key)) return undefined;
    at = at[key];
  }
  return at;
}

const asText = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

export function holds(when: readonly AutomationCondition[], fired: Fired): boolean {
  return when.every(({ field, op, value }) => {
    const v = read(fired, field);
    switch (op) {
      case 'eq':
        return v === value || (v !== undefined && v !== null && value !== null && asText(v) === asText(value));
      case 'neq':
        return asText(v) !== asText(value);
      case 'contains':
        return asText(v).toLowerCase().includes(asText(value).toLowerCase()) && asText(value) !== '';
      default: {
        const [a, b] = [v === null || v === '' ? NaN : Number(v), value === null || value === '' ? NaN : Number(value)];
        return op === 'gt' ? a > b : a < b;
      }
    }
  });
}

/** The action's input for what fired. A text that is one place alone keeps the value's own type. */
export function fill(input: AutomationDefinition['input'], fired: Fired): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    const alone = typeof v === 'string' ? /^\s*\{\{([^{}]*)\}\}\s*$/.exec(v)?.[1]?.trim() : undefined;
    const value = typeof v !== 'string' ? v : alone !== undefined ? (read(fired, alone) ?? null) : v.replace(HOLE, (_all, place: string) => asText(read(fired, place.trim())));
    Object.defineProperty(out, k, { value, enumerable: true });
  }
  return out;
}

/**
 * Whether an action may be automated at all: a change its developer opened to flows, that does not
 * always need a person, and that asks for no secret (nobody would be there to give it).
 */
export function automatable(d: ActionDeclaration): boolean {
  if (d.kind !== 'change' || d.autonomy === 'manual' || !d.surfaces.includes('flow')) return false;
  return !parseActionFields(d.input).some((f) => (f.secret || isSecretKey(f.name)) && f.rules[0] === 'required');
}
/** `assisted`: prepared by the automation, run by a person's yes. Money and what cannot be undone, always. */
export const approves = (d: ActionDeclaration): boolean => d.autonomy !== 'auto' || d.risk === 'confirm';

const FIELD = /^[A-Za-z0-9_]{1,64}$/;
/** The places of what fired, two levels deep: the names of its fields, never what they hold. */
export function placesOf(fired: Fired): string[] {
  const names = (at: string, value: Readonly<Record<string, unknown>>, deep: number): string[] =>
    Object.entries(value).flatMap(([k, v]) => (!FIELD.test(k) ? [] : isRecord(v) && deep > 1 ? names(`${at}.${k}`, v, deep - 1) : [`${at}.${k}`]));
  return [...names('data', fired.data, 2), ...names('contact', fired.contact, 1).filter((p) => PLACE.test(p))].slice(0, 40);
}
