/** What `/api/automations` answers (`@solobrand/actions/automations`), without its looks. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '../api/client.js';
import type { ApiClient } from '../index.js';

export type AutomationValue = string | number | boolean | null;

export type AutomationTrigger = { readonly type: 'event'; readonly event: string } | { readonly type: 'schedule'; readonly every: 'hourly' | 'daily'; readonly hour?: number };

export interface AutomationCondition {
  readonly field: string;
  readonly op: 'eq' | 'neq' | 'gt' | 'lt' | 'contains';
  readonly value: AutomationValue;
}

export interface AutomationDraft {
  readonly name: string;
  readonly trigger: AutomationTrigger;
  readonly when: readonly AutomationCondition[];
  readonly action: string;
  readonly input: Readonly<Record<string, AutomationValue>>;
}

export interface AutomationItem extends AutomationDraft {
  readonly id: number;
  readonly action_label: string;
  readonly enabled: boolean;
  /** The app turned it off by itself: its person is gone, or no longer manages the app. */
  readonly stopped: 'person' | null;
  /** Only its person changes it or answers for it. */
  readonly mine: boolean;
  readonly by: string | null;
}

export interface AutomationRunItem {
  readonly id: number;
  readonly automation_id: number;
  readonly name: string;
  readonly status: 'queued' | 'waiting' | 'running' | 'done' | 'failed' | 'declined' | 'cancelled' | 'expired';
  readonly code: string | null;
  readonly message: string | null;
  readonly mine: boolean;
  readonly created_at: string;
  readonly finished_at: string | null;
}

export interface AutomationActionOption {
  readonly id: string;
  readonly label: string;
  readonly description: string | null;
  /** Each run waits for its person. */
  readonly asks: boolean;
  readonly credits: boolean;
  readonly fields: readonly { readonly name: string; readonly type: string; readonly required: boolean; readonly values?: readonly string[] }[];
}

export interface AutomationsData {
  readonly automations: readonly AutomationItem[];
  readonly runs: readonly AutomationRunItem[];
  readonly events: readonly { readonly event: string; readonly places: readonly string[] }[];
  readonly actions: readonly AutomationActionOption[];
}

export interface AutomationReview {
  readonly confirms: boolean;
  readonly preview?: unknown;
  readonly confirmation_id?: string;
  readonly error?: { readonly code: string; readonly message: string };
}

export interface AutomationAnswer {
  readonly status: 'done' | 'failed' | 'waiting';
  readonly error?: { readonly code: string; readonly message: string };
}

export interface AutomationsState {
  readonly data: AutomationsData | null;
  /** Why it could not be read, in the person's language. */
  readonly error: string | null;
  reload(): Promise<void>;
  /** Creates one, or changes the one with that id. */
  save(draft: AutomationDraft, id?: number): Promise<void>;
  turn(id: number, on: boolean): Promise<void>;
  remove(id: number): Promise<void>;
  /** What a waiting run would do, now. */
  review(run: number): Promise<AutomationReview>;
  approve(run: number, confirmationId?: string): Promise<AutomationAnswer>;
  decline(run: number): Promise<void>;
}

export const AUTOMATIONS_PATH = '/api/automations';

export function useAutomations(client: ApiClient, path: string = AUTOMATIONS_PATH): AutomationsState {
  const [data, setData] = useState<AutomationsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The answer that counts is the last one asked for. */
  const asked = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const mine = ++asked.current;
    try {
      const next = await client.get<AutomationsData>(path);
      if (mine !== asked.current) return;
      setData(next);
      setError(null);
    } catch (e) {
      if (mine === asked.current) setError(isApiError(e) ? e.message : '');
    }
  }, [client, path]);

  useEffect(() => {
    void reload();
    return () => {
      asked.current++;
    };
  }, [reload]);

  /** Whatever it answered, what is on screen may be old. */
  const then = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } finally {
      await reload();
    }
  };

  return {
    data,
    error,
    reload,
    // Not reloaded when it fails: the person is still writing it.
    save: async (draft, id) => {
      await (id === undefined ? client.post(path, draft) : client.put(`${path}/${id}`, draft));
      await reload();
    },
    turn: (id, on) => then(client.post(`${path}/${id}/switch`, { enabled: on })),
    remove: (id) => then(client.delete(`${path}/${id}`)),
    review: (run) => client.post<AutomationReview>(`${path}/runs/${run}/review`),
    approve: (run, confirmationId) => then(client.post<AutomationAnswer>(`${path}/runs/${run}/approve`, confirmationId === undefined ? {} : { confirmation_id: confirmationId })),
    decline: (run) => then(client.post(`${path}/runs/${run}/decline`)),
  };
}

/**
 * Whether this person makes automations here, and how many runs wait for them: for the menu's link.
 * `when` asks again when it changes (the page's path).
 */
export function useAutomationsAccess(client: ApiClient, when?: unknown, path: string = AUTOMATIONS_PATH): { readonly enabled: boolean; readonly waiting: number } {
  const [access, setAccess] = useState({ enabled: false, waiting: 0 });
  useEffect(() => {
    let here = true;
    client.get<{ enabled?: unknown; waiting?: unknown }>(`${path}/access`).then(
      (r) => here && setAccess({ enabled: r.enabled === true, waiting: Number(r.waiting) || 0 }),
      () => here && setAccess({ enabled: false, waiting: 0 }),
    );
    return () => {
      here = false;
    };
  }, [client, path, when]);
  return access;
}
