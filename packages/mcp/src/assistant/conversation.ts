/**
 * The conversation as it travels between the browser and the app. It is kept in the browser, not in
 * the database: nothing to retain, nothing to leak later. So every field is checked here, and nothing
 * in it grants anything: what runs is decided by the person's session and the runner, never by what
 * the history says was answered or approved before.
 */
export interface TextBlock {
  readonly type: 'text';
  readonly text: string;
}
export interface ToolUseBlock {
  readonly type: 'tool_use';
  readonly id: string;
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
}
export interface ToolResultBlock {
  readonly type: 'tool_result';
  readonly tool_use_id: string;
  readonly content: string;
  readonly is_error?: boolean;
}
export type Message =
  | { readonly role: 'user'; readonly content: string | readonly ToolResultBlock[] }
  | { readonly role: 'assistant'; readonly content: readonly (TextBlock | ToolUseBlock)[] };

export interface Decision {
  readonly approve: boolean;
  readonly confirmation_id?: string;
}

export interface TurnRequest {
  readonly messages: readonly Message[];
  readonly decisions: ReadonlyMap<string, Decision>;
}

/** What one person may write at once. */
export const MAX_TEXT = 4000;
export const MAX_MESSAGES = 200;
/** Tools the model may ask for in one message. */
export const MAX_CALLS = 8;
/** What is sent to the model: `ai.chat` takes 50 messages and 120 000 bytes of blocks. */
const SENT_MESSAGES = 48;
const SENT_BYTES = 100_000;

const CALL_ID = /^[A-Za-z0-9_-]{8,100}$/;
const TOOL = /^[a-z][a-z0-9_]{0,63}$/;
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One tool call as the model (or the history) writes it, or null. */
export function toolUse(v: unknown): ToolUseBlock | null {
  if (!isRecord(v)) return null;
  const { id, name, input } = v;
  // PHP writes an empty object as [].
  const args = Array.isArray(input) && input.length === 0 ? {} : input;
  return typeof id === 'string' && CALL_ID.test(id) && typeof name === 'string' && TOOL.test(name) && isRecord(args) ? { type: 'tool_use', id, name, input: args } : null;
}

function message(v: unknown): Message | null {
  if (!isRecord(v)) return null;
  const { role, content } = v;
  if (role === 'user' && typeof content === 'string') return content.trim() !== '' && content.length <= MAX_TEXT ? { role, content } : null;
  if (!Array.isArray(content) || content.length === 0 || content.length > MAX_CALLS + 1) return null;
  if (role === 'user') {
    const blocks: ToolResultBlock[] = [];
    for (const b of content as unknown[]) {
      if (!isRecord(b) || b['type'] !== 'tool_result' || typeof b['tool_use_id'] !== 'string' || !CALL_ID.test(b['tool_use_id']) || typeof b['content'] !== 'string') return null;
      blocks.push({ type: 'tool_result', tool_use_id: b['tool_use_id'], content: b['content'], ...(b['is_error'] === true ? { is_error: true } : {}) });
    }
    return { role, content: blocks };
  }
  if (role !== 'assistant') return null;
  const blocks: (TextBlock | ToolUseBlock)[] = [];
  for (const b of content as unknown[]) {
    if (isRecord(b) && b['type'] === 'text' && typeof b['text'] === 'string' && b['text'] !== '') blocks.push({ type: 'text', text: b['text'] });
    else {
      const use = isRecord(b) && b['type'] === 'tool_use' ? toolUse(b) : null;
      if (use === null) return null;
      blocks.push(use);
    }
  }
  return { role, content: blocks };
}

export const callsOf = (m: Message | undefined): readonly ToolUseBlock[] => (m?.role === 'assistant' ? m.content.filter((b): b is ToolUseBlock => b.type === 'tool_use') : []);
const isPerson = (m: Message): boolean => m.role === 'user' && typeof m.content === 'string';

/** The body of a turn, checked whole; null when anything in it is not a conversation of ours. */
export function turnRequest(body: unknown): TurnRequest | null {
  if (!isRecord(body) || !Array.isArray(body['messages']) || body['messages'].length === 0 || body['messages'].length > MAX_MESSAGES) return null;
  const messages: Message[] = [];
  for (const raw of body['messages'] as unknown[]) {
    const m = message(raw);
    if (m === null) return null;
    messages.push(m);
  }
  // It starts with the person, every call is answered right after it, and what is left to do is at the end.
  if (!isPerson(messages[0] as Message)) return null;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i] as Message;
    const pending = callsOf(messages[i - 1]).map((c) => c.id);
    const answered = m.role === 'user' && typeof m.content !== 'string' ? m.content.map((b) => b.tool_use_id) : [];
    if (pending.length !== answered.length || pending.some((id) => !answered.includes(id)) || new Set(pending).size !== pending.length) return null;
  }
  const last = messages[messages.length - 1] as Message;
  if (last.role === 'assistant' && callsOf(last).length === 0) return null;

  const decisions = new Map<string, Decision>();
  if (body['decisions'] !== undefined) {
    if (!isRecord(body['decisions'])) return null;
    for (const [id, d] of Object.entries(body['decisions'])) {
      if (!CALL_ID.test(id) || !isRecord(d) || typeof d['approve'] !== 'boolean') return null;
      const cid = d['confirmation_id'];
      if (cid !== undefined && (typeof cid !== 'string' || cid.length > 128)) return null;
      decisions.set(id, { approve: d['approve'], ...(cid !== undefined ? { confirmation_id: cid } : {}) });
    }
  }
  return { messages, decisions };
}

/** The model's messages since the person last wrote: how long it has been working on its own. */
export function stepsSincePerson(messages: readonly Message[]): number {
  let n = 0;
  for (let i = messages.length - 1; i >= 0 && !isPerson(messages[i] as Message); i--) if ((messages[i] as Message).role === 'assistant') n++;
  return n;
}

/** The end of the conversation that fits the model, always starting where the person speaks. */
export function recent(messages: readonly Message[]): readonly Message[] {
  const size = (from: number): number => new TextEncoder().encode(JSON.stringify(messages.slice(from))).length;
  let from = 0;
  while (messages.length - from > SENT_MESSAGES || size(from) > SENT_BYTES) {
    const next = messages.findIndex((m, i) => i > from && isPerson(m));
    if (next === -1) break;
    from = next;
  }
  return messages.slice(from);
}
