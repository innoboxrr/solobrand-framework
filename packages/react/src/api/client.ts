/**
 * The same-origin API client. One instance per app (AuthProvider makes one
 * if you do not pass yours).
 *
 * - `credentials: 'same-origin'`: the session cookie travels, never to
 *   another origin. Paths must be app-relative (`/api/...`); an absolute or
 *   protocol-relative URL is refused before any request leaves.
 * - CSRF: the token is read ONLY from the `X-CSRF-Token` response header
 *   (`GET /auth/csrf`, 204 without one for a guest, and the login response, which rotates it). It is
 *   fetched once, lazily, before the first unsafe request, and sent back in
 *   `X-CSRF-Token` on POST/PUT/PATCH/DELETE. A 419 refreshes it and retries
 *   the request once.
 * - Success unwraps `{ data }`, except a body with `meta` (pagination), which comes back whole. Failure throws an `ApiClientError` (an
 *   `ApiError`) with the status, a stable code and the field errors.
 */
import type { ApiClient, ApiError } from '../index.js';

export const CSRF_HEADER = 'X-CSRF-Token';

/** Stable error codes the client can throw: the server's, plus two of its own. */
export type ApiErrorCode =
  | 'validation_failed'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'csrf_mismatch'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'unavailable'
  | 'internal'
  /** fetch itself failed (offline, DNS, CORS). */
  | 'network'
  /** The client refused the request (e.g. a URL outside the app). */
  | 'invalid_request';

const CODE_BY_STATUS: Readonly<Record<number, ApiErrorCode>> = {
  400: 'invalid_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  419: 'csrf_mismatch',
  422: 'validation_failed',
  429: 'rate_limited',
  503: 'unavailable',
};

export function codeForStatus(status: number): ApiErrorCode {
  return CODE_BY_STATUS[status] ?? (status === 0 ? 'network' : 'internal');
}

export class ApiClientError extends Error implements ApiError {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
  /** `Retry-After` in seconds, when the server sent one (429). */
  readonly retryAfter?: number;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    extra: { errors?: Readonly<Record<string, readonly string[]>>; retryAfter?: number } = {},
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    if (extra.errors !== undefined) this.errors = extra.errors;
    if (extra.retryAfter !== undefined) this.retryAfter = extra.retryAfter;
  }
}

export function isApiError(value: unknown): value is ApiClientError {
  return value instanceof ApiClientError;
}

export interface ApiClientOptions {
  /** Defaults to the global `fetch` (looked up per call, so tests can stub it). */
  readonly fetch?: typeof fetch;
  /** The UI locale, sent as `Accept-Language` so server messages match the screen. */
  readonly locale?: () => string | undefined;
  /** Where the CSRF token is fetched (default `/auth/csrf`, under `base`). */
  readonly csrfPath?: string;
}

/** `ApiClient` plus the CSRF controls AuthProvider uses. */
export interface SoloApiClient extends ApiClient {
  /** Fetches a fresh CSRF token now. */
  refreshCsrf(): Promise<void>;
  /** Forgets the token (after logout); the next unsafe request fetches a new one. */
  clearCsrf(): void;
}

type Query = Record<string, string | number | boolean | undefined>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** True for `/x`, `x`, `?a`; false for `https://…`, `//host`, `/\host`, `javascript:`. */
function isAppRelative(path: string): boolean {
  // Any ASCII control character (TAB, CR, LF, NUL, DEL…) is refused: the URL parser strips
  // TAB/CR/LF anywhere, so `/<TAB>/evil.com` would pass the checks below and still be fetched
  // from evil.com (SEC-018).
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return false;
  if (/^[\\/]{2}/.test(path) || /^\/\\/.test(path)) return false;
  return true;
}

function joinUrl(base: string, path: string, query?: Query): string {
  const b = base.endsWith('/') ? base.slice(0, -1) : base;
  const p = path === '' || path.startsWith('/') || path.startsWith('?') ? path : `/${path}`;
  let url = `${b}${p}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const key of Object.keys(query)) {
      const value = query[key];
      if (value !== undefined) qs.append(key, String(value));
    }
    const s = qs.toString();
    if (s !== '') url += (url.includes('?') ? '&' : '?') + s;
  }
  return url;
}

function readFieldErrors(value: unknown): Record<string, readonly string[]> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, readonly string[]> = {};
  let any = false;
  for (const [field, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const texts = list.filter((x): x is string => typeof x === 'string');
    // defineProperty: a field named `__proto__` stays a plain own key.
    Object.defineProperty(out, field, { value: texts, enumerable: true, writable: true, configurable: true });
    any = true;
  }
  return any ? out : undefined;
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text().catch(() => '');
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

async function toError(res: Response): Promise<ApiClientError> {
  const body = await readJson(res);
  const record = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const code = codeForStatus(res.status);
  const message = typeof record.message === 'string' && record.message !== '' ? record.message : `errors.${code}`;
  const extra: { errors?: Record<string, readonly string[]>; retryAfter?: number } = {};
  const errors = readFieldErrors(record.errors);
  if (errors) extra.errors = errors;
  const retry = Number(res.headers.get('retry-after'));
  if (res.headers.has('retry-after') && Number.isFinite(retry) && retry >= 0) extra.retryAfter = retry;
  return new ApiClientError(res.status, code, message, extra);
}

/**
 * `{ data }` → `data`; a body that also carries `meta` (a paginated index:
 * `{ data, meta: { page, perPage, total, lastPage } }`) comes back whole, so
 * the caller keeps the pagination. Anything else is returned as is.
 */
export function unwrap<T>(json: unknown): T {
  if (json === null || typeof json !== 'object' || Array.isArray(json) || !('data' in json)) return json as T;
  if ('meta' in json) return json as T;
  return (json as { data: T }).data;
}

export function createApiClient(base = '', options: ApiClientOptions = {}): SoloApiClient {
  if (!isAppRelative(base)) throw new ApiClientError(0, 'invalid_request', 'errors.invalid_request');
  const doFetch = (input: string, init: RequestInit): Promise<Response> => (options.fetch ?? globalThis.fetch)(input, init);
  const csrfUrl = joinUrl(base, options.csrfPath ?? '/auth/csrf');

  /** undefined: not fetched yet; null: the server gave none (a guest). */
  let token: string | null | undefined;
  let pending: Promise<void> | null = null;

  const remember = (res: Response): void => {
    const t = res.headers.get(CSRF_HEADER);
    if (t !== null && t !== '') token = t;
  };

  const headers = (extra?: Record<string, string>): Headers => {
    const h = new Headers({ Accept: 'application/json', ...extra });
    const locale = options.locale?.();
    if (locale) h.set('Accept-Language', locale);
    return h;
  };

  const refreshCsrf = (): Promise<void> => {
    if (pending) return pending;
    pending = (async () => {
      try {
        const res = await doFetch(csrfUrl, { method: 'GET', credentials: 'same-origin', headers: headers(), cache: 'no-store' });
        token = null;
        // Only the header counts (never a cookie or the body).
        remember(res);
      } catch {
        token = null;
      } finally {
        pending = null;
      }
    })();
    return pending;
  };

  async function send<T>(method: Method, path: string, body?: unknown, query?: Query): Promise<T> {
    if (!isAppRelative(path)) throw new ApiClientError(0, 'invalid_request', 'errors.invalid_request');
    const url = joinUrl(base, path, query);
    const unsafe = method !== 'GET';

    const attempt = async (): Promise<Response> => {
      if (unsafe && token === undefined) await refreshCsrf();
      const h = headers(body !== undefined ? { 'Content-Type': 'application/json' } : undefined);
      if (unsafe && token) h.set(CSRF_HEADER, token);
      const init: RequestInit = { method, credentials: 'same-origin', headers: h };
      if (body !== undefined) init.body = JSON.stringify(body);
      try {
        return await doFetch(url, init);
      } catch {
        throw new ApiClientError(0, 'network', 'errors.network');
      }
    };

    let res = await attempt();
    if (unsafe && res.status === 419) {
      await refreshCsrf();
      res = await attempt();
    }
    remember(res);
    if (!res.ok) throw await toError(res);
    const json = await readJson(res);
    return unwrap<T>(json);
  }

  return {
    get: <T>(path: string, query?: Query) => send<T>('GET', path, undefined, query),
    post: <T>(path: string, body?: unknown) => send<T>('POST', path, body),
    put: <T>(path: string, body?: unknown) => send<T>('PUT', path, body),
    patch: <T>(path: string, body?: unknown) => send<T>('PATCH', path, body),
    delete: <T = void>(path: string) => send<T>('DELETE', path),
    refreshCsrf,
    clearCsrf: () => {
      token = undefined;
    },
  };
}
