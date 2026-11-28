import { ok, type Logger, type Result } from '@solobrand/core';
import type { Mailer } from '../contracts.js';

export type SentMail = Parameters<Mailer['send']>[0];

/** Keeps every message in memory: for tests and local development. */
export interface MemoryMailer extends Mailer {
  readonly sent: SentMail[];
  /** The last message sent to `to`, if any. */
  last(to?: string): SentMail | undefined;
}

export function memoryMailer(): MemoryMailer {
  const sent: SentMail[] = [];
  return {
    sent,
    async send(message): Promise<Result<void>> {
      sent.push(message);
      return ok(undefined);
    },
    last(to) {
      for (let i = sent.length - 1; i >= 0; i--) {
        const m = sent[i];
        if (m && (to === undefined || m.to === to)) return m;
      }
      return undefined;
    },
  };
}

/**
 * The default when nothing else bound `authTokens.mailer`: refuses to send and
 * warns once per kind of call. It logs no recipient and no body (a body holds a
 * live link). @solobrand/platform binds the real mailer.
 */
export function unconfiguredMailer(logger?: Logger): Mailer {
  return {
    async send() {
      logger?.warn('auth.mailer_not_configured');
      return { ok: false, error: { code: 'unavailable', status: 503, messageKey: 'auth.mailer_not_configured' } };
    },
  };
}
