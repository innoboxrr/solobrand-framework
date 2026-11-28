/**
 * @solobrand/platform — public contracts (FROZEN by F0) + stubs. Implemented by F8 (P24-63).
 *
 * The bridge to SoloBrand. An app never holds a provider key: mail, AI,
 * images and measurement are asked of SoloBrand with the app's own token
 * (secret `SOLOBRAND_APP_TOKEN`), and SoloBrand charges credits.
 * An app IS an event source of the CRM: `events.emit()` posts signed events.
 */
import { notImplemented, token, type Result, type Token } from '@solobrand/core';

export interface PlatformEvent {
  /** Declared in the app's event source, e.g. 'reserva.creada', 'crm.sale.paid'. */
  readonly type: string;
  /** Idempotency: the same id twice is counted once. */
  readonly id: string;
  readonly occurredAt: string;
  readonly contact?: { readonly email?: string; readonly phone?: string; readonly name?: string };
  readonly data: Readonly<Record<string, unknown>>;
}

export interface PlatformClient {
  readonly events: {
    /** Fire-and-keep: queued with waitUntil, retried; a failure is logged, never thrown at the user. */
    emit(event: Omit<PlatformEvent, 'id' | 'occurredAt'> & Partial<Pick<PlatformEvent, 'id' | 'occurredAt'>>): Promise<void>;
  };
  readonly services: {
    call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>): Promise<Result<O>>;
  };
  readonly mail: {
    send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>>;
  };
}

export const platformToken: Token<PlatformClient> = token<PlatformClient>('platform');

export function createPlatformClient(_env: Readonly<Record<string, unknown>>, _ctx: ExecutionContext): PlatformClient {
  return notImplemented('F8 platform');
}
