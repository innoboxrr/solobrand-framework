import type { Application, EventBus, Listener, Logger } from './contracts.js';

interface Entry {
  readonly listener: Listener<unknown>;
}

/** Describes an unknown thrown value for a structured log line. */
export function describeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const out: Record<string, unknown> = { name: error.name, message: error.message };
    if ('code' in error && typeof error.code === 'string') out['code'] = error.code;
    if (error.stack) out['stack'] = error.stack;
    return out;
  }
  return { value: String(error) };
}

/**
 * In-process event bus. Listeners run one after another in the order they
 * were added; a listener that throws (or rejects) is reported through the
 * logger and the remaining listeners still run. `emit` never rejects.
 */
export class Events implements EventBus {
  private readonly listeners = new Map<string, Entry[]>();

  constructor(
    private readonly app: () => Application,
    private readonly logger: () => Logger,
  ) {}

  on<P>(event: string, listener: Listener<P>): () => void {
    const entry: Entry = { listener: listener as Listener<unknown> };
    const list = this.listeners.get(event) ?? [];
    list.push(entry);
    this.listeners.set(event, list);
    return () => {
      const current = this.listeners.get(event);
      if (!current) return;
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
      if (current.length === 0) this.listeners.delete(event);
    };
  }

  /** `as`: the app its listeners are handed, when it is told from inside a request (`applicationIn`). */
  async emit<P>(event: string, payload: P, as?: Application): Promise<void> {
    // Snapshot: listeners added or removed while emitting affect the next emit.
    const list = [...(this.listeners.get(event) ?? [])];
    for (const [index, entry] of list.entries()) {
      try {
        await entry.listener(payload, as ?? this.app());
      } catch (error) {
        this.logger().error('events.listener_failed', { event, listener: index, error: describeError(error) });
      }
    }
  }

  /** Number of listeners for an event (for tests and diagnostics). */
  count(event: string): number {
    return this.listeners.get(event)?.length ?? 0;
  }
}
