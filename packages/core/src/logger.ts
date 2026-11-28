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
 * Keys whose values are never written (SEC-003, SEC-015), at any depth, case-insensitive.
 * Matched ANYWHERE in the key, not anchored: `current_password`, `new_password`,
 * `x-auth-token`, `client_secret`, `sb_session_id` are as secret as `password`. Short words
 * (`pwd`, `pass`, `pin`, `otp`, `clave`) only as a whole segment, so `passenger` survives.
 * One pattern for the whole framework: `@solobrand/platform` scrubs event data with it too.
 */
export const SECRET_KEY_PATTERN =
  /(password|passwd|passphrase|contrase(?:ñ|n)a|secret(?!ar)|token(?![a-z])|authorization|cookie|api[-_]?key|csrf|private[-_]?key|session[-_]?id)|(?:^|[-_.])(?:pwd|pass|pin|otp|clave)(?:$|[-_.])/i;

export const DEFAULT_REDACT: readonly RegExp[] = [SECRET_KEY_PATTERN];

export const REDACTED = '[REDACTED]';

/** Credentials that travel INSIDE a string value: auth headers, cookies, secret query params. */
const IN_STRING: readonly (readonly [RegExp, string])[] = [
  [/\b(Bearer|Basic)\s+[^\s"',;]+/gi, `$1 ${REDACTED}`],
  [/\b((?:set-)?cookie:\s*)[^\r\n"]+/gi, `$1${REDACTED}`],
  [/([?&#](?:[a-z0-9_-]*token|signature|sig|code|key|password|secret)=)[^&#\s"']+/gi, `$1${REDACTED}`],
];

/** A string with every embedded credential replaced by `[REDACTED]`. */
export function redactString(value: string): string {
  let out = value;
  for (const [pattern, replacement] of IN_STRING) out = out.replace(pattern, replacement);
  return out;
}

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
    if (typeof value === 'string') return redactString(value);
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
