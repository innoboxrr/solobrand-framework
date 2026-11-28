import { AppError, createLogger, err, ok, systemClock, type AppErrorShape, type Clock, type ErrorCode, type Logger, type Result } from '@solobrand/core';
import type { PlatformClient, PlatformEvent } from './index.js';
import { readPlatformEnv, type PlatformEnv } from './env.js';
import { SIGNATURE_HEADER, signEvent } from './signature.js';
import { ulid } from './ulid.js';

// ── Options ────────────────────────────────────────────────────────────

export interface PlatformClientOptions {
  /** Default `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Default a JSON logger (`createLogger()`). */
  logger?: Logger;
  clock?: Clock;
  /** Retries after the first event delivery attempt, on 5xx / 429 / network errors. Default 3. */
  retries?: number;
  /** Backoff before retry n (1-based) is `backoffMs * 2^(n-1)`. Default 250 ms → 250, 500, 1000. */
  backoffMs?: number;
  /** How the client waits between retries (tests pass a no-op). Default `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  /** Per-request timeout. Default 10 000 ms. */
  timeoutMs?: number;
  /** Biggest services response read, in bytes. Default 1 MiB. */
  maxResponseBytes?: number;
}

export type EmitInput = Parameters<PlatformClient['events']['emit']>[0];

/** `events.sale.*` input: money in minor units (cents) and an ISO 4217 code. */
export interface SaleInput {
  readonly amount_minor: number;
  readonly currency: string;
  readonly contact?: PlatformEvent['contact'];
  readonly id?: string;
  readonly occurredAt?: string;
  readonly [field: string]: unknown;
}

export interface SaleEvents {
  /** `crm.sale.paid` */
  paid(sale: SaleInput): Promise<void>;
  /** `crm.sale.refunded` */
  refunded(sale: SaleInput): Promise<void>;
  /** `crm.sale.failed` */
  failed(sale: SaleInput): Promise<void>;
}

/** What `createPlatformClient` returns: the frozen `PlatformClient` plus `events.sale`. */
export interface SoloBrandPlatformClient extends PlatformClient {
  readonly events: PlatformClient['events'] & { readonly sale: SaleEvents };
}

// ── Rules ──────────────────────────────────────────────────────────────

/** Event types and service names: lowercase, dot-separated, no path characters (T-PL-1). */
export const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]*(\.[a-z0-9][a-z0-9_-]*)*$/;
const MAX_NAME = 100;

export function isValidName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= MAX_NAME && NAME_PATTERN.test(name);
}

/** Keys never forwarded in event data, at any depth (T-PL-5). */
export const SECRET_KEY = /^(password.*|.*_?token|.*secret.*|authorization|cookie|set-cookie|api[-_]?key|x-api-key|x-csrf-token|.*_hash|otp|pin|cvv|cvc|card_?number)$/i;

const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** A JSON-safe deep copy of `data` without secret-named keys. */
export function scrubData(value: unknown, depth = 0): unknown {
  if (depth > 20) return null;
  if (Array.isArray(value)) return value.map((v) => scrubData(v, depth + 1));
  if (value !== null && typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k) || UNSAFE_KEYS.has(k) || v === undefined || typeof v === 'function') continue;
      out[k] = scrubData(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

const CURRENCY = /^[A-Z]{3}$/;
const RETRYABLE = (status: number): boolean => status >= 500 || status === 429;

function appError(code: ErrorCode, messageKey: string, extra: { params?: Record<string, string | number>; errors?: Record<string, readonly string[]> } = {}): AppErrorShape {
  const e = new AppError(code, messageKey, extra);
  const shape: { -readonly [K in keyof AppErrorShape]: AppErrorShape[K] } = { code: e.code, status: e.status, messageKey: e.messageKey };
  if (e.params) shape.params = e.params;
  if (e.errors) shape.errors = e.errors;
  return shape;
}

/** `{ ok:false, reason }` from SoloBrand → our error. Unknown reasons are not echoed. */
const REASONS: Readonly<Record<string, readonly [ErrorCode, string]>> = {
  no_credits: ['unavailable', 'platform.no_credits'],
  insufficient_credits: ['unavailable', 'platform.no_credits'],
  rate_limited: ['rate_limited', 'platform.rate_limited'],
  invalid_input: ['validation_failed', 'platform.invalid_input'],
  validation_failed: ['validation_failed', 'platform.invalid_input'],
  forbidden: ['forbidden', 'platform.forbidden'],
  unauthorized: ['internal', 'platform.unauthorized'],
  not_found: ['internal', 'platform.service_not_found'],
  unavailable: ['unavailable', 'platform.unavailable'],
};

/** HTTP status from SoloBrand → our error (`platform.no_credits` for 402). */
export function errorForStatus(status: number, service: string): AppErrorShape {
  if (status === 402) return appError('unavailable', 'platform.no_credits');
  if (status === 401) return appError('internal', 'platform.unauthorized');
  if (status === 403) return appError('forbidden', 'platform.forbidden');
  if (status === 404) return appError('internal', 'platform.service_not_found', { params: { service } });
  if (status === 400 || status === 422) return appError('validation_failed', 'platform.invalid_input');
  if (status === 429) return appError('rate_limited', 'platform.rate_limited');
  if (status >= 300 && status < 400) return appError('unavailable', 'platform.bad_response');
  return appError('unavailable', 'platform.unavailable');
}

function stringArrays(value: unknown): Record<string, readonly string[]> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, readonly string[]> = {};
  for (const [k, v] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(k)) continue;
    if (!Array.isArray(v) || !v.every((s): s is string => typeof s === 'string')) return undefined;
    out[k] = v;
  }
  return out;
}

function errorForReason(body: Record<string, unknown>, status: number, service: string): AppErrorShape {
  const reason = typeof body['reason'] === 'string' ? body['reason'] : undefined;
  const mapped = reason !== undefined ? REASONS[reason] : undefined;
  if (mapped) {
    const [code, key] = mapped;
    const errors = code === 'validation_failed' ? stringArrays(body['errors']) : undefined;
    return appError(code, key, key === 'platform.service_not_found' ? { params: { service } } : errors ? { errors } : {});
  }
  if (status >= 400) return errorForStatus(status, service);
  return appError('unavailable', 'platform.service_failed');
}

/** Reads at most `max` bytes; null when bigger (T-PL-4). */
async function readCapped(response: Response, max: number): Promise<string | null> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    all.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function timeoutSignal(ms: number): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ms) : undefined;
}

// ── The client ─────────────────────────────────────────────────────────

/**
 * Builds the client. Reads the env first: a missing/invalid name throws at boot
 * (`platform.env_missing` / `platform.env_invalid`), never later in a request.
 */
export function buildPlatformClient(
  env: Readonly<Record<string, unknown>>,
  ctx: ExecutionContext,
  options: PlatformClientOptions = {},
): SoloBrandPlatformClient {
  const config: PlatformEnv = readPlatformEnv(env);
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const logger = options.logger ?? createLogger();
  const clock = options.clock ?? systemClock;
  const retries = Math.max(0, Math.floor(options.retries ?? 3));
  const backoffMs = Math.max(0, options.backoffMs ?? 250);
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxResponseBytes = options.maxResponseBytes ?? 1024 * 1024;

  const withTimeout = (init: RequestInit): RequestInit => {
    const signal = timeoutSignal(timeoutMs);
    return signal ? { ...init, signal } : init;
  };

  // ── events ──
  async function deliver(type: string, id: string, body: string): Promise<void> {
    const attempts = retries + 1;
    let last: Record<string, unknown> = {};
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (attempt > 1) await sleep(backoffMs * 2 ** (attempt - 2));
      try {
        const timestamp = Math.floor(clock.now().getTime() / 1000);
        const response = await doFetch(
          config.eventsUrl.href,
          withTimeout({
            method: 'POST',
            redirect: 'manual',
            headers: {
              'Content-Type': 'application/json',
              'Idempotency-Key': id,
              [SIGNATURE_HEADER]: await signEvent(config.eventsKey, timestamp, body),
            },
            body,
          }),
        );
        await response.body?.cancel();
        if (response.ok) return;
        last = { status: response.status };
        if (!RETRYABLE(response.status)) break;
      } catch (error) {
        last = { error: errorName(error) };
      }
      if (attempt < attempts) logger.warn('platform.event_retry', { type, id, attempt, ...last });
    }
    // Only the type, the id and why — never the contact or data (personal data).
    logger.error('platform.event_failed', { type, id, attempts, ...last });
  }

  async function emit(event: EmitInput): Promise<void> {
    const type: unknown = event.type;
    if (!isValidName(type)) {
      logger.error('platform.event_invalid', { reason: 'type' });
      return;
    }
    const id = event.id ?? ulid(clock.now().getTime());
    const occurredAt = event.occurredAt ?? clock.now().toISOString();
    if (typeof id !== 'string' || id === '' || id.length > 128 || Number.isNaN(Date.parse(occurredAt))) {
      logger.error('platform.event_invalid', { type, reason: typeof id !== 'string' || id === '' || id.length > 128 ? 'id' : 'occurredAt' });
      return;
    }
    let body: string;
    try {
      const envelope: Record<string, unknown> = { id, type, occurredAt: new Date(occurredAt).toISOString(), data: scrubData(event.data ?? {}) };
      if (event.contact) envelope['contact'] = scrubData(event.contact);
      body = JSON.stringify(envelope);
    } catch (error) {
      logger.error('platform.event_invalid', { type, id, reason: 'data', error: errorName(error) });
      return;
    }
    const job = deliver(type, id, body).catch((error: unknown) => {
      logger.error('platform.event_failed', { type, id, error: errorName(error) });
    });
    ctx.waitUntil(job);
  }

  function saleEmitter(type: string): (sale: SaleInput) => Promise<void> {
    return async (sale) => {
      const { amount_minor, currency, contact, id, occurredAt, ...rest } = sale;
      if (typeof amount_minor !== 'number' || !Number.isSafeInteger(amount_minor) || amount_minor < 0) {
        logger.error('platform.event_invalid', { type, reason: 'amount_minor' });
        return;
      }
      const code = typeof currency === 'string' ? currency.toUpperCase() : '';
      if (!CURRENCY.test(code)) {
        logger.error('platform.event_invalid', { type, reason: 'currency' });
        return;
      }
      await emit({
        type,
        data: { ...rest, amount_minor, currency: code },
        ...(contact ? { contact } : {}),
        ...(id !== undefined ? { id } : {}),
        ...(occurredAt !== undefined ? { occurredAt } : {}),
      });
    };
  }

  // ── services ──
  const servicesBase = config.servicesUrl.href.replace(/\/+$/, '');

  async function call<O = unknown>(service: string, input: Readonly<Record<string, unknown>>): Promise<Result<O>> {
    if (!isValidName(service)) {
      logger.error('platform.service_invalid', {});
      return err(appError('internal', 'platform.service_invalid', { params: { service: String(service).slice(0, 40) } }));
    }
    const url = `${servicesBase}/${service}`;
    let response: Response;
    try {
      response = await doFetch(
        url,
        withTimeout({
          method: 'POST',
          redirect: 'manual',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${config.appToken}` },
          body: JSON.stringify(input ?? {}),
        }),
      );
    } catch (error) {
      logger.error('platform.service_failed', { service, error: errorName(error) });
      return err(appError('unavailable', 'platform.unavailable'));
    }
    const fail = (error: AppErrorShape, why: Record<string, unknown> = {}): Result<O> => {
      logger.warn('platform.service_failed', { service, status: response.status, code: error.code, messageKey: error.messageKey, ...why });
      return err(error);
    };
    // Redirects are never followed: the token must not reach another host (T-PL-2).
    if ((response.type as string) === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel();
      return fail(appError('unavailable', 'platform.bad_response'), { reason: 'redirect' });
    }
    const text = await readCapped(response, maxResponseBytes).catch(() => null);
    if (text === null) return fail(appError('unavailable', 'platform.bad_response'), { reason: 'too_large' });
    let body: unknown;
    try {
      body = text === '' ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
      if (response.ok) return fail(appError('unavailable', 'platform.bad_response'), { reason: 'not_json' });
    }
    const record = body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
    if (!response.ok) {
      if (response.status === 402) return fail(errorForStatus(402, service));
      return fail(record && record['ok'] === false ? errorForReason(record, response.status, service) : errorForStatus(response.status, service));
    }
    if (record && record['ok'] === false) return fail(errorForReason(record, response.status, service));
    if (record && record['ok'] === true) return ok(('value' in record ? record['value'] : record['data']) as O);
    return ok(body as O);
  }

  // ── mail ──
  async function send(message: { to: string; subject: string; text: string; html?: string }): Promise<Result<void>> {
    const lineBreak = /[\r\n]/;
    if (
      typeof message?.to !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(message.to) ||
      message.to.length > 320 ||
      typeof message.subject !== 'string' ||
      lineBreak.test(message.subject) ||
      typeof message.text !== 'string' ||
      (message.html !== undefined && typeof message.html !== 'string')
    ) {
      return err(appError('validation_failed', 'platform.mail_invalid'));
    }
    const input: Record<string, unknown> = { to: message.to, subject: message.subject, text: message.text };
    if (message.html !== undefined) input['html'] = message.html;
    const result = await call('mail.send', input);
    return result.ok ? ok(undefined) : result;
  }

  return {
    events: {
      emit,
      sale: { paid: saleEmitter('crm.sale.paid'), refunded: saleEmitter('crm.sale.refunded'), failed: saleEmitter('crm.sale.failed') },
    },
    services: { call },
    mail: { send },
  };
}
