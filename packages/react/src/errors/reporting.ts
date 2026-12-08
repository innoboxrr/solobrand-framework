/**
 * Errors of the visitor's browser, sent to the app (P24-139): the Worker writes them to its logs as
 * `client.error` (and to the agency's Sentry when the app has `SENTRY_DSN`). See
 * `clientErrorsProvider` in `@solobrand/http`.
 *
 *   installErrorReporting({ release: import.meta.env.VITE_RELEASE });   // once, in main.tsx
 *   reportError(error, 'react');                                         // from an error boundary
 *
 * It never sends cookies (the endpoint is public; no CSRF needed), never the page's query or
 * fragment (tokens travel there), at most `maxReports` per page load, and each distinct error once.
 */
export const CLIENT_ERRORS_PATH = '/api/client-errors';

export type ClientErrorKind = 'error' | 'unhandledrejection' | 'react' | 'manual';

export interface ErrorReportingOptions {
  /** The app's endpoint. Default `/api/client-errors`. */
  readonly endpoint?: string;
  /** Reports per page load. Default 10. */
  readonly maxReports?: number;
  /** The build or version, to tell releases apart. */
  readonly release?: string;
  /** Return false to drop a report (a known noisy extension, a third-party script). */
  readonly filter?: (report: ClientErrorPayload) => boolean;
  /** For tests. Default the global `fetch`. */
  readonly fetch?: typeof fetch;
}

export interface ClientErrorPayload {
  readonly kind: ClientErrorKind;
  readonly message: string;
  readonly name?: string;
  readonly stack?: string;
  readonly source?: string;
  readonly line?: number;
  readonly column?: number;
  readonly page?: string;
  readonly release?: string;
}

interface State {
  readonly options: ErrorReportingOptions;
  sent: number;
  readonly seen: Set<string>;
}

let state: State | null = null;

function pageWithoutQuery(): string | undefined {
  if (typeof location === 'undefined') return undefined;
  return `${location.origin}${location.pathname}`;
}

function describe(error: unknown): { message: string; name?: string; stack?: string } {
  if (error instanceof Error) return { message: error.message || error.name, name: error.name, ...(error.stack !== undefined ? { stack: error.stack } : {}) };
  if (typeof error === 'string') return { message: error };
  try {
    return { message: JSON.stringify(error) ?? String(error) };
  } catch {
    return { message: String(error) };
  }
}

function send(payload: ClientErrorPayload): void {
  const s = state;
  if (s === null) return;
  const max = s.options.maxReports ?? 10;
  if (s.sent >= max) return;
  const key = `${payload.kind}|${payload.message}|${payload.stack?.split('\n')[1] ?? payload.source ?? ''}`;
  if (s.seen.has(key)) return;
  if (s.options.filter !== undefined && !s.options.filter(payload)) return;
  s.seen.add(key);
  s.sent++;
  const body = JSON.stringify(payload).slice(0, 16_000);
  const f = s.options.fetch ?? (typeof fetch === 'function' ? fetch : undefined);
  if (f === undefined) return;
  // keepalive: the report survives a navigation; credentials omitted: no cookie, so no CSRF.
  void f(s.options.endpoint ?? CLIENT_ERRORS_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true, credentials: 'omit' }).catch(() => {
    /* reporting must never raise an error of its own */
  });
}

/** Reports an error you caught (an error boundary, a failed effect). No-op until installed. */
export function reportError(error: unknown, kind: ClientErrorKind = 'manual'): void {
  if (state === null) return;
  const d = describe(error);
  const page = pageWithoutQuery();
  const release = state.options.release;
  send({ kind, ...d, ...(page !== undefined ? { page } : {}), ...(release !== undefined ? { release } : {}) });
}

/**
 * Listens to `error` and `unhandledrejection` on `window`. Call once; a second call replaces the
 * options. Returns the uninstaller.
 */
export function installErrorReporting(options: ErrorReportingOptions = {}): () => void {
  if (typeof window === 'undefined') return () => {};
  uninstall?.();
  state = { options, sent: 0, seen: new Set() };
  const onError = (e: ErrorEvent): void => {
    // A resource that failed to load (img, script) is an Event, not an ErrorEvent with a message.
    if (!(e instanceof ErrorEvent) || (e.message === '' && e.error === undefined)) return;
    const d = describe(e.error ?? e.message);
    const page = pageWithoutQuery();
    send({
      kind: 'error',
      ...d,
      ...(e.filename ? { source: e.filename } : {}),
      ...(e.lineno ? { line: e.lineno } : {}),
      ...(e.colno ? { column: e.colno } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(options.release !== undefined ? { release: options.release } : {}),
    });
  };
  const onRejection = (e: PromiseRejectionEvent): void => reportError(e.reason, 'unhandledrejection');
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  const off = (): void => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    state = null;
    uninstall = null;
  };
  uninstall = off;
  return off;
}

let uninstall: (() => void) | null = null;
