/** The events an app emits, from what it already declares: nothing to write twice. */
import { isSecretKey } from '@solobrand/core';
import type { RegisteredAction } from '../contracts.js';
import type { AutomationEvent } from './definition.js';

export interface AutomationEventSources {
  /** `app.json` → `models`: their `events`, fields and contact. */
  readonly models?: Readonly<Record<string, unknown>>;
  /** The registry: the event each action emits, with its output. */
  readonly actions?: readonly RegisteredAction<never>[];
  /** The plugins' manifests: `events.emits`. */
  readonly plugins?: readonly { readonly events: { readonly emits: readonly string[] } }[];
}

const keysOf = (v: unknown): string[] => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.keys(v) : []);
const valuesOf = (v: unknown): string[] => (typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.values(v) : []).filter((x): x is string => typeof x === 'string');

export function automationEvents(sources: AutomationEventSources): AutomationEvent[] {
  const found = new Map<string, Set<string>>();
  const add = (event: string, places: readonly string[]): void => {
    const all = found.get(event) ?? new Set<string>();
    for (const p of places) all.add(p);
    found.set(event, all);
  };
  for (const model of Object.values(sources.models ?? {})) {
    const m = (typeof model === 'object' && model !== null ? model : {}) as Readonly<Record<string, unknown>>;
    // Secret-looking fields never leave in an event.
    const places = ['data.id', ...keysOf(m['fields']).filter((f) => !isSecretKey(f)).map((f) => `data.${f}`), ...keysOf(m['contact']).map((c) => `contact.${c}`)];
    for (const event of valuesOf(m['events'])) add(event, places);
  }
  for (const { declaration: d } of sources.actions ?? []) if (d.events !== null) add(d.events, Object.keys(d.output ?? {}).filter((f) => !isSecretKey(f)).map((f) => `data.${f}`));
  for (const p of sources.plugins ?? []) for (const event of p.events.emits) add(event, []);
  return [...found].map(([event, places]) => ({ event, places: [...places] })).sort((a, b) => (a.event < b.event ? -1 : 1));
}
