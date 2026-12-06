/**
 * The `http` part of the host contract, implemented once for every app: an app's
 * `host/http.ts` only re-exports it (`export * from '@solobrand/plugins/host-http'` or the
 * named exports of `hostHttp`).
 */
import { AppError } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import type { HttpContext } from '@solobrand/http';
import type { HostHttp, HostIssue } from './host.js';

export function dbOf(ctx: HttpContext): Database {
  return ctx.container.make(dbTokens.database);
}

/** The app clock (tests can freeze it) as UTC ISO. */
export function nowIso(ctx: HttpContext): string {
  return ctx.app.clock.now().toISOString();
}

/** A JSON column, or `fallback` when it is empty or not JSON. */
export function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (typeof raw !== 'string' || raw === '') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** A positive integer route parameter, or 404. */
export function idParam(ctx: HttpContext, name = 'id'): number {
  const raw = ctx.params[name] ?? '';
  if (!/^[1-9][0-9]{0,15}$/.test(raw)) throw new AppError('not_found');
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new AppError('not_found');
  return n;
}

/** The JSON body as a plain object, or 422. */
export async function bodyOf(ctx: HttpContext): Promise<Readonly<Record<string, unknown>>> {
  const body = await ctx.body();
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new AppError('validation_failed', 'plugins.host.expected_object', { errors: { body: ['plugins.host.expected_object'] } });
  return body as Readonly<Record<string, unknown>>;
}

/** `key?a=1&b=x`: the format the error renderer reads (params travel with the key). */
function messageEntry(e: HostIssue): string {
  if (e.params === undefined) return e.key;
  const qs = Object.entries(e.params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
  return `${e.key}?${qs}`;
}

/** A 422 with one entry per path (`content.sections[0].title.es`), under `prefix`. At most 100. */
export function invalid(errors: readonly HostIssue[], prefix: string): AppError {
  const out: Record<string, string[]> = {};
  for (const e of errors.slice(0, 100)) {
    const field = e.path === '' ? prefix : prefix === '' ? e.path : `${prefix}.${e.path}`;
    if (!Object.prototype.hasOwnProperty.call(out, field)) Object.defineProperty(out, field, { value: [], enumerable: true, writable: true, configurable: true });
    out[field]?.push(messageEntry(e));
  }
  return new AppError('validation_failed', 'plugins.host.invalid', { errors: out });
}

/** A 422 on one field. */
export function fieldError(field: string, key: string, params?: Record<string, string | number>): AppError {
  return invalid([params === undefined ? { path: '', key } : { path: '', key, params }], field);
}

export const hostHttp: HostHttp = { bodyOf, dbOf, nowIso, idParam, invalid, fieldError, parseJson };
