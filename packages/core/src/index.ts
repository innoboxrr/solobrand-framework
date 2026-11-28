export type * from './contracts.js';
import type { AppErrorShape, Application, CoreTokens, ErrorCode, Locale, Result, ServiceProvider, Token } from './contracts.js';

export function token<T>(description: string): Token<T> {
  return Symbol(description) as Token<T>;
}

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

/** The one map from code to HTTP status. */
export const STATUS: Readonly<Record<ErrorCode, number>> = {
  validation_failed: 422,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  csrf_mismatch: 419,
  payload_too_large: 413,
  invalid_state: 409,
  unavailable: 503,
  internal: 500,
};

export class AppError extends Error implements AppErrorShape {
  readonly status: number;
  readonly messageKey: string;
  readonly params?: Readonly<Record<string, string | number>>;
  readonly errors?: Readonly<Record<string, readonly string[]>>;

  constructor(
    readonly code: ErrorCode,
    messageKey: string = `errors.${code}`,
    extra: { params?: Record<string, string | number>; errors?: Record<string, readonly string[]> } = {},
  ) {
    super(messageKey);
    this.name = 'AppError';
    this.status = STATUS[code];
    this.messageKey = messageKey;
    if (extra.params) this.params = extra.params;
    if (extra.errors) this.errors = extra.errors;
  }
}

export const tokens: CoreTokens = {
  app: token('core.app'),
  config: token('core.config'),
  events: token('core.events'),
  i18n: token('core.i18n'),
  clock: token('core.clock'),
  logger: token('core.logger'),
};

export interface CreateApplicationOptions {
  env: Readonly<Record<string, unknown>>;
  providers?: readonly ServiceProvider[];
  config?: Readonly<Record<string, unknown>>;
  locale?: Locale;
}

/** A stub F0 leaves for a front to replace: it says who owns it. */
export function notImplemented(front: string): never {
  throw new AppError('internal', 'errors.not_implemented', { params: { front } });
}

/** Implemented by F1 (P24-56). */
export function createApplication(_options: CreateApplicationOptions): Application {
  return notImplemented('F1 core');
}
