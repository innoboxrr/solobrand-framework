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
 * Secret keys (SEC-003, SEC-015, AUD-37), at any depth. A key is split into words —
 * camelCase, snake_case, kebab-case, dots, acronyms (`XCSRFToken` → xcsrf, token) — and a
 * word list decides, so `refreshTokens`, `tokenHash`, `otpCode`, `X-Api-Key`, `sb_session_id`
 * are caught while `author`, `passenger` and `secretary` are not.
 *
 * - Whole words: password variants, token(s), secret(s), jwt, credential(s), otp, pin, auth,
 *   authorization, bearer, cookie(s), csrf / xsrf, signature, sig, clave.
 * - Pairs: api key, private key, secret key, access key, session id.
 * - Inside a word (keys written without separators): `password`, `passwd`, `passphrase`,
 *   `contraseña`, `secret` (not `secretar…`), `authorization`, `credential`, `cookie`, `csrf`,
 *   `xsrf`, `jwt`, `signature`, `apikey`, `privatekey`, `accesskey`, `sessionid`; a word that
 *   ends in `token(s)` (`accesstoken`) or starts with `otp`.
 *
 * One rule decided on purpose: a key whose ONLY secret words are `token` / `tokens` and whose
 * value is a NUMBER stays visible (`tokens: 3`, `max_tokens: 1000` are counts; a real token
 * is never a number). A string, array or object under it is redacted, and every other secret
 * word redacts numbers too (`pin: 1234`, `otp: 123456`).
 */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  'password',
  'passwords',
  'passwd',
  'passphrase',
  'pwd',
  'pass',
  'contraseña',
  'contrasena',
  'clave',
  'secret',
  'secrets',
  'jwt',
  'jwts',
  'credential',
  'credentials',
  'otp',
  'pin',
  'auth',
  'authorization',
  'bearer',
  'cookie',
  'cookies',
  'csrf',
  'xsrf',
  'signature',
  'sig',
]);
const TOKEN_WORDS: ReadonlySet<string> = new Set(['token', 'tokens']);
const SECRET_PAIRS: readonly (readonly [string, string])[] = [
  ['api', 'key'],
  ['private', 'key'],
  ['secret', 'key'],
  ['access', 'key'],
  ['session', 'id'],
];
const SECRET_INSIDE =
  /password|passwd|passphrase|contrase(?:ñ|n)a|secret(?!ar)|authorization|credential|cookie|csrf|xsrf|jwt|signature|apikey|privatekey|accesskey|sessionid|.tokens?$|^otp/;

/** `refreshTokens` → refresh, tokens; `XCSRFToken` → xcsrf, token; `sb_session-id` → sb, session, id. */
export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9ñ]+/)
    .filter((w) => w !== '');
}

/** `secret`: always redacted. `token`: only token words (a number stays visible). `none`. */
export function secretKind(key: string): 'none' | 'token' | 'secret' {
  const words = keyWords(key);
  let token = false;
  for (const [i, w] of words.entries()) {
    if (TOKEN_WORDS.has(w)) {
      token = true;
      continue;
    }
    if (SECRET_WORDS.has(w) || SECRET_INSIDE.test(w)) return 'secret';
    const next = words[i + 1];
    if (next !== undefined && SECRET_PAIRS.some(([a, b]) => a === w && b === next)) return 'secret';
  }
  return token ? 'token' : 'none';
}

/** True for a key whose value must never be written (any kind of secret). */
export function isSecretKey(key: string): boolean {
  return secretKind(key) !== 'none';
}

/**
 * The framework's secret-key test: `SECRET_KEY_PATTERN.test(key)`. It was a RegExp; a word
 * split does not fit one, so it is an object with the same `test`. `@solobrand/platform`
 * scrubs event data with it.
 */
export const SECRET_KEY_PATTERN: { readonly test: (key: string) => boolean } = Object.freeze({ test: isSecretKey });

export const REDACTED = '[REDACTED]';

const isCount = (value: unknown): boolean => (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'bigint';

/** A JSON pair inside a string: `"key": value` (group 1 key, 2 colon, 3 value). */
const JSON_PAIR = /"([^"\\]{1,128})"(\s*:\s*)("(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*|true|false)/g;
/** The same, JSON escaped inside JSON: `\"key\": \"value\"`. */
const ESCAPED_JSON_PAIR = /\\"([^"\\]{1,128})\\"(\s*:\s*)(\\"(?:[^"\\]|\\(?!")[\s\S])*\\"|-?\d[\d.eE+-]*|true|false)/g;

function jsonPair(quote: string) {
  return (match: string, key: string, colon: string, value: string): string => {
    const kind = secretKind(key);
    if (kind === 'none') return match;
    if (kind === 'token' && !value.startsWith(quote)) return match; // a count, as for keys
    return `${quote}${key}${quote}${colon}${quote}${REDACTED}${quote}`;
  };
}

/** `scheme://user:password@host` keeps the user; `scheme://token@host` loses all of it. */
function userinfo(_match: string, scheme: string, info: string): string {
  const colon = info.indexOf(':');
  return colon >= 0 ? `${scheme}${info.slice(0, colon)}:${REDACTED}@` : `${scheme}${REDACTED}@`;
}

type Replacer = (match: string, ...groups: string[]) => string;

/** Credentials that travel INSIDE a string value: auth headers, cookies, URLs, query params, JSON. */
const IN_STRING: readonly (readonly [RegExp, string | Replacer])[] = [
  [/\b(Bearer|Basic)\s+[^\s"',;]+/gi, `$1 ${REDACTED}`],
  [/\b((?:set-)?cookie:\s*)[^\r\n"]+/gi, `$1${REDACTED}`],
  [/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/?#@"'<>]+)@/gi, userinfo as Replacer],
  [/(?<![a-z0-9_-])([a-z0-9_-]*(?:token|key|secret|password|passwd|credential|signature|sig|code|otp|jwt)s?=)[^&#\s"']+/gi, `$1${REDACTED}`],
  [JSON_PAIR, jsonPair('"') as Replacer],
  [ESCAPED_JSON_PAIR, jsonPair('\\"') as Replacer],
];

/** A string with every embedded credential replaced by `[REDACTED]`. */
export function redactString(value: string): string {
  let out = value;
  for (const [pattern, replacement] of IN_STRING) {
    out = typeof replacement === 'string' ? out.replace(pattern, replacement) : out.replace(pattern, replacement);
  }
  return out;
}

export interface LoggerOptions {
  /**
   * Extra key patterns to redact. They EXTEND the default secret-key rule
   * ({@link isSecretKey}); the defaults cannot be turned off.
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

function keyMatcher(extra: readonly (RegExp | string)[] = []): (key: string, value: unknown) => boolean {
  const patterns = extra.map((p) => (typeof p === 'string' ? new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') : p));
  return (key, value) => {
    const kind = secretKind(key);
    if (kind === 'secret' || (kind === 'token' && !isCount(value))) return true;
    return patterns.some((p) => {
      p.lastIndex = 0;
      return p.test(key);
    });
  };
}

/** JSON.stringify that redacts secrets and survives Errors, bigints and cycles. */
function serialize(record: Record<string, unknown>, redacted: (key: string, value: unknown) => boolean, reserved: ReadonlySet<string>): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(record, function (this: unknown, key: string, value: unknown) {
    const topLevelReserved = this === record && reserved.has(key);
    if (key !== '' && !topLevelReserved && value !== undefined && redacted(key, value)) return REDACTED;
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
