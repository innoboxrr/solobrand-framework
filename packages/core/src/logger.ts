import type { Clock, Logger } from './contracts.js';
import { systemClock } from './clock.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

const RESERVED: ReadonlySet<string> = new Set(['level', 'message', 'time']);

/** Where a log line goes. Default: `console.log` / `console.warn` / `console.error`. */
export type LogSink = (level: LogLevel, line: string) => void;

const consoleSink: LogSink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

/**
 * Context keys whose values are never written (SEC-003), at any depth, case-insensitive:
 * passwords, tokens (`token`, `*_token`, `SOLOBRAND_APP_TOKEN`), secrets, auth headers,
 * cookies, API keys, CSRF tokens.
 */
export const DEFAULT_REDACT: readonly RegExp[] = [
  /^(password.*|.*_?token|.*secret.*|authorization|proxy-authorization|cookie|set-cookie|api[-_]?key|x-api-key|x-csrf-token)$/i,
];

export const REDACTED = '[REDACTED]';

/** `Bearer <credential>` / `Basic <credential>` inside any string value. */
const CREDENTIAL_IN_STRING = /\b(Bearer|Basic)\s+[^\s"',;]+/gi;

export interface LoggerOptions {
  /**
   * Extra key patterns to redact. They EXTEND {@link DEFAULT_REDACT}; the
   * defaults cannot be turned off.
   */
  redact?: readonly (RegExp | string)[];
  /** Lines below this level are dropped. Default `debug`. */
  level?: LogLevel;
  /** Fields added to every line. */
  context?: Record<string, unknown>;
  clock?: Clock;
  sink?: LogSink;
}

export interface StructuredLogger extends Logger {
  /** A logger that adds `context` to every line. */
  child(context: Record<string, unknown>): StructuredLogger;
}

function keyMatcher(extra: readonly (RegExp | string)[] = []): (key: string) => boolean {
  const patterns = [...DEFAULT_REDACT, ...extra.map((p) => (typeof p === 'string' ? new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : p))];
  return (key) =>
    patterns.some((p) => {
      p.lastIndex = 0;
      return p.test(key);
    });
}

/** JSON.stringify that redacts secrets and survives Errors, bigints and cycles. */
function serialize(record: Record<string, unknown>, redacted: (key: string) => boolean, reserved: ReadonlySet<string>): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(record, function (this: unknown, key: string, value: unknown) {
    const topLevelReserved = this === record && reserved.has(key);
    if (key !== '' && !topLevelReserved && value !== undefined && redacted(key)) return REDACTED;
    if (typeof value === 'string') return value.replace(CREDENTIAL_IN_STRING, `$1 ${REDACTED}`);
    if (typeof value === 'bigint') return value.toString();
    if (value instanceof Error) {
      return { name: value.name, message: value.message, ...(value.stack ? { stack: value.stack } : {}) };
    }
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
    }
    return value;
  });
}

/** A logger that writes one structured JSON object per line. */
export function createLogger(options: LoggerOptions = {}): StructuredLogger {
  const min = ORDER[options.level ?? 'debug'];
  const clock = options.clock ?? systemClock;
  const sink = options.sink ?? consoleSink;
  const base = options.context ?? {};
  const redacted = keyMatcher(options.redact);

  const write = (level: LogLevel, message: string, context?: Record<string, unknown>): void => {
    if (ORDER[level] < min) return;
    // Reserved fields win over context so a line can always be parsed the same way.
    const line = serialize({ ...base, ...context, level, message, time: clock.now().toISOString() }, redacted, RESERVED);
    sink(level, line);
  };

  return {
    debug: (m, c) => write('debug', m, c),
    info: (m, c) => write('info', m, c),
    warn: (m, c) => write('warn', m, c),
    error: (m, c) => write('error', m, c),
    child: (context) => createLogger({ ...options, context: { ...base, ...context } }),
  };
}
