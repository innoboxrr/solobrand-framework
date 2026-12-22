/**
 * The conversation with the app's assistant (`@solobrand/mcp/assistant`), without its looks. It is kept
 * here, in memory, and travels whole with each turn: closing the page forgets it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../index.js';
import { isApiError } from '../api/client.js';

interface Block {
  readonly type: string;
  readonly text?: string;
}
interface Message {
  readonly role: 'user' | 'assistant';
  readonly content: string | readonly Block[];
}

/** What the person decides on before it runs. */
export interface AssistantAsk {
  readonly id: string;
  readonly action: string;
  readonly label: string;
  /** It cannot be undone, or money moves. */
  readonly confirms: boolean;
  readonly preview: unknown;
  readonly confirmation_id?: string;
}

interface Turn {
  readonly append: readonly Message[];
  readonly state: 'more' | 'ask' | 'done' | 'error';
  readonly asks: readonly AssistantAsk[];
  readonly ran: readonly { readonly label: string; readonly ok: boolean }[];
  readonly next: readonly string[];
  readonly error?: { readonly code: string; readonly message: string };
}

export type AssistantLine =
  | { readonly kind: 'person' | 'assistant'; readonly text: string }
  /** Something the assistant did, by its name. */
  | { readonly kind: 'ran'; readonly text: string; readonly ok: boolean };

export interface AssistantState {
  /** null while it is not known; false: the owner has it off, or not for this person. */
  readonly enabled: boolean | null;
  readonly lines: readonly AssistantLine[];
  readonly busy: boolean;
  /** What it is looking at right now. */
  readonly doing: readonly string[];
  readonly asks: readonly AssistantAsk[];
  readonly error: string | null;
  send(text: string): void;
  /** The person's answer to one of `asks`. It goes when every one has an answer. */
  decide(id: string, approve: boolean): void;
  /** Tries the last turn again, after an error. What already ran does not run twice. */
  retry(): void;
  clear(): void;
}

export interface UseAssistantOptions {
  readonly client: ApiClient;
  /** Default `/api/assistant`. */
  readonly endpoint?: string;
  /** `buyer`: with the store's own session (`@solobrand/buyers`). Default: the app's user. */
  readonly audience?: 'user' | 'buyer';
}

type Decisions = Readonly<Record<string, { readonly approve: boolean; readonly confirmation_id?: string }>>;

const textOf = (m: Message): string => (typeof m.content === 'string' ? m.content : m.content.flatMap((b) => (b.type === 'text' && b.text !== undefined ? [b.text] : [])).join('\n'));

export function useAssistant({ client, endpoint = '/api/assistant', audience = 'user' }: UseAssistantOptions): AssistantState {
  const path = audience === 'buyer' ? `${endpoint}?as=buyer` : endpoint;
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [lines, setLines] = useState<readonly AssistantLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [doing, setDoing] = useState<readonly string[]>([]);
  const [asks, setAsks] = useState<readonly AssistantAsk[]>([]);
  const [error, setError] = useState<string | null>(null);
  const history = useRef<readonly Message[]>([]);
  const decisions = useRef<Decisions>({});
  const working = useRef(false);
  /** Bumped by `clear` and by leaving: an answer that comes later belongs to nobody. */
  const epoch = useRef(0);

  useEffect(() => {
    const mine = ++epoch.current;
    client.get<{ enabled?: unknown }>(path).then(
      (r) => mine === epoch.current && setEnabled(r.enabled === true),
      () => mine === epoch.current && setEnabled(false),
    );
    return () => {
      epoch.current++;
    };
  }, [client, path]);

  const run = useCallback(async (): Promise<void> => {
    if (working.current) return;
    working.current = true;
    const mine = epoch.current;
    setBusy(true);
    setError(null);
    try {
      for (;;) {
        const turn = await client.post<Turn>(path, { messages: history.current, decisions: decisions.current });
        if (mine !== epoch.current) return;
        history.current = [...history.current, ...turn.append];
        setLines((before) => [
          ...before,
          ...turn.ran.map((r): AssistantLine => ({ kind: 'ran', text: r.label, ok: r.ok })),
          ...turn.append.flatMap((m): AssistantLine[] => (m.role === 'assistant' && textOf(m) !== '' ? [{ kind: 'assistant', text: textOf(m) }] : [])),
        ]);
        setDoing(turn.next);
        if (turn.state === 'error') setError(turn.error?.message ?? '');
        if (turn.state === 'ask') setAsks(turn.asks);
        else decisions.current = {};
        if (turn.state !== 'more') return;
      }
    } catch (e) {
      if (mine === epoch.current) setError(isApiError(e) ? e.message : '');
    } finally {
      if (mine === epoch.current) {
        working.current = false;
        setBusy(false);
        setDoing([]);
      }
    }
  }, [client, path]);

  const send = useCallback(
    (raw: string): void => {
      const text = raw.trim();
      if (text === '' || working.current || asks.length > 0) return;
      history.current = [...history.current, { role: 'user', content: text }];
      setLines((before) => [...before, { kind: 'person', text }]);
      void run();
    },
    [asks, run],
  );

  const decide = useCallback(
    (id: string, approve: boolean): void => {
      const ask = asks.find((a) => a.id === id);
      if (ask === undefined || working.current) return;
      decisions.current = { ...decisions.current, [id]: { approve, ...(approve && ask.confirmation_id !== undefined ? { confirmation_id: ask.confirmation_id } : {}) } };
      const left = asks.filter((a) => a.id !== id);
      setAsks(left);
      if (left.length === 0) void run();
    },
    [asks, run],
  );

  const clear = useCallback((): void => {
    epoch.current++;
    working.current = false;
    history.current = [];
    decisions.current = {};
    setLines([]);
    setAsks([]);
    setDoing([]);
    setError(null);
    setBusy(false);
  }, []);

  return { enabled, lines, busy, doing, asks, error, send, decide, retry: () => void run(), clear };
}
