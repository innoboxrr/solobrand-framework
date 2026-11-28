import type { Clock, Logger } from './contracts.js';
import { systemClock } from './clock.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const ORDER: Readonly<Record<LogLevel, number>> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Where a log line goes. Default: `console.log` / `console.warn` / `console.error`. */
export type LogSink = (level: LogLevel, line: string) => void;

const consoleSink: LogSink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

export interface LoggerOptions {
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

/** JSON.stringify that survives Errors, bigints and cycles. */
function serialize(record: Record<string, unknown>): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(record, (_key, value: unknown) => {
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

  const write = (level: LogLevel, message: string, context?: Record<string, unknown>): void => {
    if (ORDER[level] < min) return;
    // Reserved fields win over context so a line can always be parsed the same way.
    const line = serialize({ ...base, ...context, level, message, time: clock.now().toISOString() });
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
