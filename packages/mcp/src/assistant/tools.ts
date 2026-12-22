/**
 * The app's actions as the assistant's tools: the same registry, filtered by the same runner for this
 * person, on the surface `assistant`. `ai.chat` takes 20 tools at most; an app where the person has
 * more gives the model two instead: search the catalog, and run what it found. Either way what runs
 * is an action, through the same gates.
 */
import { type ActionDeclaration, type ActionLocale } from '@solobrand/actions';
import { MCP_RESERVED_ARGUMENTS, toolOf } from '../runtime/tools.js';
import type { ToolUseBlock } from './conversation.js';

export interface ChatTool {
  readonly name: string;
  readonly description: string;
  readonly input_schema: Readonly<Record<string, unknown>>;
}

export const MAX_TOOLS = 20;
const MAX_NAME = 64;
const MAX_SCHEMA = 8000;
const FOUND = 6;
const SEARCH = 'search_actions';
const RUN = 'run_action';

/** What a tool call means: an action with its input, a search of the catalog, or nothing we know. */
export type Target = { readonly kind: 'action'; readonly id: string; readonly input: Readonly<Record<string, unknown>> } | { readonly kind: 'search'; readonly query: string } | { readonly kind: 'unknown' };

export interface Toolbox {
  readonly tools: readonly ChatTool[];
  target(use: ToolUseBlock): Target;
  search(query: string): unknown;
}

/** `bookings.confirm_booking` → `bookings__confirm_booking`: a tool's name has no dots. */
const nameOf = (id: string): string => id.replaceAll('.', '__');
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

/** An action's input without the door's own arguments: the yes is the person's, never the model's. */
function schemaOf(decl: ActionDeclaration, locale: ActionLocale): Readonly<Record<string, unknown>> {
  const { inputSchema } = toolOf(decl, locale);
  const properties = { ...(inputSchema['properties'] as Record<string, unknown>) };
  for (const name of MCP_RESERVED_ARGUMENTS) delete properties[name];
  return { ...inputSchema, properties };
}

const describe = (decl: ActionDeclaration, locale: ActionLocale): string => [`${decl.label[locale]}.`, ...(decl.description !== null ? [decl.description[locale]] : [])].join(' ').slice(0, 1900);

const words = (text: string): string[] =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);

const TEXT: Readonly<Record<ActionLocale, { search: string; query: string; run: string; action: string; input: string }>> = {
  es: {
    search: 'Busca qué acciones de la app sirven para algo. Úsala antes de run_action: devuelve el nombre exacto de cada acción y los datos que pide.',
    query: 'Qué quieres hacer, en pocas palabras.',
    run: 'Corre una acción de la app que encontraste con search_actions.',
    action: 'El nombre exacto que devolvió search_actions.',
    input: 'Los datos de la acción, según su input_schema.',
  },
  en: {
    search: 'Finds which actions of the app can do something. Use it before run_action: it returns the exact name of each action and the data it asks for.',
    query: 'What you want to do, in a few words.',
    run: 'Runs an action of the app that you found with search_actions.',
    action: 'The exact name search_actions returned.',
    input: "The action's data, following its input_schema.",
  },
};

export function toolbox(declarations: readonly ActionDeclaration[], locale: ActionLocale): Toolbox {
  const byName = new Map(declarations.map((d) => [nameOf(d.id), d.id]));
  const direct = declarations.map((d): ChatTool => ({ name: nameOf(d.id), description: describe(d, locale), input_schema: schemaOf(d, locale) }));
  const fits = direct.length <= MAX_TOOLS && direct.every((t) => t.name.length <= MAX_NAME && bytes(t.input_schema) <= MAX_SCHEMA);

  const search = (query: string): unknown => {
    const wanted = words(query);
    const scored = declarations.map((d) => {
      const has = words(`${d.id} ${d.label.es} ${d.label.en} ${d.description?.es ?? ''} ${d.description?.en ?? ''}`);
      return { d, score: wanted.filter((w) => has.some((h) => h.startsWith(w.slice(0, 5)))).length };
    });
    const found = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, FOUND);
    // Nothing alike: the names, so that it can choose rather than guess.
    if (found.length === 0) return { found: [], all: declarations.map((d) => `${d.id}: ${d.label[locale]}`).slice(0, 200) };
    return { found: found.map(({ d }) => ({ action: d.id, description: describe(d, locale), input_schema: schemaOf(d, locale) })) };
  };

  if (fits) {
    return {
      tools: direct,
      search,
      target(use) {
        const id = byName.get(use.name);
        return id === undefined ? { kind: 'unknown' } : { kind: 'action', id, input: use.input };
      },
    };
  }
  const t = TEXT[locale];
  return {
    tools: [
      { name: SEARCH, description: t.search, input_schema: { type: 'object', properties: { query: { type: 'string', description: t.query } }, required: ['query'], additionalProperties: false } },
      { name: RUN, description: t.run, input_schema: { type: 'object', properties: { action: { type: 'string', description: t.action }, input: { type: 'object', description: t.input } }, required: ['action', 'input'], additionalProperties: false } },
    ],
    search,
    target(use) {
      if (use.name === SEARCH) return { kind: 'search', query: String(use.input['query'] ?? '').slice(0, 300) };
      const { action, input } = use.input;
      if (use.name !== RUN || typeof action !== 'string') return { kind: 'unknown' };
      return { kind: 'action', id: action, input: typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Readonly<Record<string, unknown>>) : {} };
    },
  };
}
