/**
 * Errors of the visitor's browser, in the app's own logs (P24-139).
 *
 * `@solobrand/react`'s `installErrorReporting()` posts what breaks in the browser to
 * `POST /api/client-errors`; this provider writes each one to the Worker's logger as
 * `client.error` — the same Logs (and exceptions view) SoloBrand already reads for the app — and,
 * when the app has the secret `SENTRY_DSN` (the agency's Sentry, never in the repo), forwards it to
 * Sentry too.
 *
 * Public by design (a visitor has no session): the body is small and cut to size, the URL loses its
 * query and fragment (a reset or invitation token must never reach a log), and each isolate admits
 * a bounded number of reports per address and in total, so a broken page or a hostile client cannot
 * flood the logs. It always answers 204: the browser learns nothing from it.
 */
import type { Application, ServiceProvider } from '@solobrand/core';
import type { HttpContext } from '../contracts.js';
import { kernelRegistry } from './registry.js';

export const CLIENT_ERRORS_PATH = '/api/client-errors';
export const SENTRY_DSN_BINDING = 'SENTRY_DSN';
const MAX_BODY = 16 * 1024;

export interface ClientErrorsOptions {
  /** Default `/api/client-errors` (the browser side's default too). */
  readonly path?: string;
  /** The secret holding the Sentry DSN. Default `SENTRY_DSN`; absent or empty ⇒ logs only. */
  readonly sentryDsnBinding?: string;
  /** Reports one address may send per minute, per isolate. Default 20. */
  readonly perAddressPerMinute?: number;
  /** Reports per minute, per isolate, from everyone. Default 300. */
  readonly totalPerMinute?: number;
  /** For tests: what reaches Sentry. Default the global `fetch`. */
  readonly fetch?: typeof fetch;
}

/** One report, as the server keeps it (every field already cut and cleaned). */
export interface ClientErrorReport {
  readonly kind: 'error' | 'unhandledrejection' | 'react' | 'manual';
  readonly message: string;
  readonly name: string | null;
  readonly stack: string | null;
  readonly source: string | null;
  readonly line: number | null;
  readonly column: number | null;
  /** Origin + path of the page, never its query or fragment. */
  readonly page: string | null;
  readonly userAgent: string | null;
  readonly release: string | null;
}

const KINDS = ['error', 'unhandledrejection', 'react', 'manual'] as const;

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (clean === '') return null;
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function int(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Origin + path: a query or fragment may carry a token (reset links, invitations). */
export function withoutQuery(value: unknown): string | null {
  const raw = text(value, 2048);
  if (raw === null) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.origin}${u.pathname}`.slice(0, 512);
  } catch {
    return raw.split(/[?#]/)[0]?.slice(0, 512) ?? null;
  }
}

/** Tokens in query strings inside a stack or a message (`…?token=abc`) are cut too. */
function scrubUrls(value: string | null): string | null {
  // The query goes; a stack frame's `:line:column` after it stays.
  return value === null ? null : value.replace(/(https?:\/\/[^\s?#)]+)[?#][^\s)]*?(?=(?::\d+){1,2}(?=[\s)]|$)|[\s)]|$)/g, '$1');
}

/** The body as a report, or null when it is not one. */
export function parseClientError(body: unknown, userAgent: string | null): ClientErrorReport | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const message = scrubUrls(text(b['message'], 1000));
  if (message === null) return null;
  const kind = KINDS.includes(b['kind'] as (typeof KINDS)[number]) ? (b['kind'] as ClientErrorReport['kind']) : 'manual';
  return {
    kind,
    message,
    name: text(b['name'], 120),
    stack: scrubUrls(text(b['stack'], 4000)),
    source: withoutQuery(b['source']),
    line: int(b['line']),
    column: int(b['column']),
    page: withoutQuery(b['page']),
    userAgent: text(userAgent, 300),
    release: text(b['release'], 80),
  };
}

/** A per-isolate fixed window: at most `max` per key per minute. */
function windowLimiter(max: number, now: () => number): (key: string) => boolean {
  let window = 0;
  let counts = new Map<string, number>();
  return (key) => {
    const w = Math.floor(now() / 60_000);
    if (w !== window) {
      window = w;
      counts = new Map();
    }
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n <= max;
  };
}

interface Dsn {
  readonly envelope: string;
  readonly dsn: string;
}

/** `https://<key>@<host>/<project>` → its envelope endpoint, or null when it is not a DSN. */
export function parseSentryDsn(value: unknown): Dsn | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const u = new URL(value.trim());
    const project = u.pathname.replace(/^\/+|\/+$/g, '');
    if (u.protocol !== 'https:' || u.username === '' || !/^\d+$/.test(project.split('/').pop() ?? '')) return null;
    const prefix = project.split('/').slice(0, -1).join('/');
    const id = project.split('/').pop() ?? '';
    const base = `${u.protocol}//${u.host}${prefix === '' ? '' : `/${prefix}`}`;
    return { envelope: `${base}/api/${id}/envelope/?sentry_key=${encodeURIComponent(u.username)}&sentry_version=7`, dsn: value.trim() };
  } catch {
    return null;
  }
}

function hex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The Sentry envelope of one browser report (an `event` item). */
export function sentryEnvelope(report: ClientErrorReport, dsn: string, at: Date, environment: string | null): string {
  const eventId = hex(16);
  const event = {
    event_id: eventId,
    timestamp: at.getTime() / 1000,
    platform: 'javascript',
    level: 'error',
    logger: 'browser',
    ...(report.release !== null ? { release: report.release } : {}),
    ...(environment !== null ? { environment } : {}),
    exception: { values: [{ type: report.name ?? 'Error', value: report.message }] },
    request: { ...(report.page !== null ? { url: report.page } : {}), ...(report.userAgent !== null ? { headers: { 'User-Agent': report.userAgent } } : {}) },
    tags: { source: 'browser', kind: report.kind },
    extra: { stack: report.stack, source: report.source, line: report.line, column: report.column },
  };
  const header = { event_id: eventId, dsn, sent_at: at.toISOString() };
  return `${JSON.stringify(header)}\n${JSON.stringify({ type: 'event' })}\n${JSON.stringify(event)}\n`;
}

export function clientErrorsProvider(options: ClientErrorsOptions = {}): ServiceProvider {
  const path = options.path ?? CLIENT_ERRORS_PATH;
  const binding = options.sentryDsnBinding ?? SENTRY_DSN_BINDING;
  return {
    name: 'http.client-errors',
    register(app: Application) {
      const now = (): number => app.clock.now().getTime();
      const perAddress = windowLimiter(options.perAddressPerMinute ?? 20, now);
      const total = windowLimiter(options.totalPerMinute ?? 300, now);
      const noContent = (): Response => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

      async function handle(ctx: HttpContext): Promise<Response> {
        // Over a limit, too big or not a report: dropped quietly, same answer.
        if (!perAddress(ctx.ip ?? 'unknown') || !total('*')) return noContent();
        const raw = await ctx.request.text().catch(() => '');
        if (raw.length === 0 || raw.length > MAX_BODY) return noContent();
        let body: unknown;
        try {
          body = JSON.parse(raw);
        } catch {
          return noContent();
        }
        const report = parseClientError(body, ctx.request.headers.get('User-Agent'));
        if (report === null) return noContent();
        app.logger.error('client.error', { ...report });
        const dsn = parseSentryDsn(app.env[binding]);
        if (dsn !== null) {
          const send = (options.fetch ?? fetch)(dsn.envelope, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-sentry-envelope' },
            body: sentryEnvelope(report, dsn.dsn, app.clock.now(), typeof app.env['APP_ENV'] === 'string' ? (app.env['APP_ENV'] as string) : null),
          })
            .then((r) => {
              if (!r.ok) app.logger.warn('client.error_sentry_failed', { status: r.status });
            })
            .catch((e: unknown) => app.logger.warn('client.error_sentry_failed', { error: e instanceof Error ? e.message : 'unknown' }));
          ctx.execution.waitUntil(send);
        }
        return noContent();
      }

      kernelRegistry(app).routes((r) => {
        r.post(path, handle).name('client-errors.store');
      });
    },
  };
}
