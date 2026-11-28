/**
 * Errors → responses. A 4xx AppError renders as the envelope with its translated
 * message and field errors; every 5xx (an AppError('internal' | 'unavailable') or
 * anything else) is the generic `errors.internal` and nothing more (AUD-32): its
 * message key, params and `errors` (binding names, config issues, rule names) go
 * to the log only.
 */
import { STATUS, type AppErrorShape, type Application, type Translator } from '@solobrand/core';
import { parseMessageKey } from '@solobrand/validation';
import type { Envelope } from '../contracts.js';
import { UnsupportedMediaTypeError } from '../context/body.js';

export const SUPPORTED_LOCALES = ['es', 'en'] as const;

export function isAppError(value: unknown): value is AppErrorShape {
  if (value === null || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.code === 'string' && Object.prototype.hasOwnProperty.call(STATUS, v.code) && typeof v.messageKey === 'string';
}

/** The request's locale from Accept-Language, among the supported ones; else the app's. */
export function translatorFor(app: Application, request: Request): Translator {
  const header = request.headers.get('accept-language');
  if (header) {
    for (const part of header.split(',')) {
      const primary = part.split(';')[0]?.trim().split('-')[0]?.toLowerCase();
      const locale = SUPPORTED_LOCALES.find((l) => l === primary);
      if (locale) return app.i18n.withLocale(locale);
    }
  }
  return app.i18n;
}

export function envelopeResponse(status: number, body: Envelope<null>, headers?: HeadersInit): Response {
  const res = Response.json(body, { status });
  if (headers) for (const [k, v] of new Headers(headers)) res.headers.set(k, v);
  return res;
}

export function renderAppError(error: AppErrorShape, t: Translator): Response {
  // The status comes from the code, never from the error object — except the one 415 this
  // package raises itself (core has no code for it).
  const status = error instanceof UnsupportedMediaTypeError ? 415 : STATUS[error.code];
  // A server error is the server's business: the client learns that it failed, not why.
  const internal = status >= 500;
  const body: { data: null; message: string; errors?: Record<string, string[]> } = {
    data: null,
    message: internal ? t.t('errors.internal') : t.t(error.messageKey, error.params),
  };
  if (error.errors && !internal) {
    const errors: Record<string, string[]> = {};
    for (const [field, keys] of Object.entries(error.errors)) {
      // Entries may carry params (`validation.max.string?max=255`, see @solobrand/validation).
      const texts = keys.map((entry) => {
        const { key, params } = parseMessageKey(entry);
        return t.t(key, { attribute: field, ...params });
      });
      Object.defineProperty(errors, field, { value: texts, enumerable: true, writable: true, configurable: true });
    }
    body.errors = errors;
  }
  const headers = new Headers();
  const retry = error.params?.retryAfter;
  if (error.code === 'rate_limited' && retry !== undefined) headers.set('retry-after', String(retry));
  // An error may carry the headers its response needs (RateLimitError: Retry-After, X-RateLimit-*).
  const own = (error as { headers?: unknown }).headers;
  if (own instanceof Headers) for (const [k, v] of own) headers.set(k, v);
  else if (own !== null && typeof own === 'object') {
    for (const [k, v] of Object.entries(own)) if (typeof v === 'string') headers.set(k, v);
  }
  return envelopeResponse(status, body, headers);
}

export function renderError(error: unknown, app: Application, request: Request): Response {
  try {
    const t = translatorFor(app, request);
    if (isAppError(error)) {
      if (STATUS[error.code] >= 500) logUnhandled(app, error);
      return renderAppError(error, t);
    }
    logUnhandled(app, error);
    return envelopeResponse(500, { data: null, message: t.t('errors.internal') });
  } catch {
    // The renderer itself failed (broken translator): a fixed, leak-free 500.
    return envelopeResponse(500, { data: null, message: 'errors.internal' });
  }
}

function logUnhandled(app: Application, error: unknown): void {
  try {
    const context: Record<string, unknown> = { error: error instanceof Error ? error.message : String(error) };
    if (isAppError(error)) {
      context.code = error.code;
      context.messageKey = error.messageKey;
      if (error.params) context.params = error.params;
      if (error.errors) context.errors = error.errors;
    }
    if (error instanceof Error && error.stack) context.stack = error.stack;
    app.logger.error('http.unhandled', context);
  } catch {
    /* logging must never turn a 500 into a crash */
  }
}
