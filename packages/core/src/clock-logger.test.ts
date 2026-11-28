import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger, fakeClock, systemClock, type LogLevel } from './index.js';

describe('Clock', () => {
  it('systemClock returns the current time', () => {
    const before = Date.now();
    const now = systemClock.now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('fakeClock is frozen, settable and advanceable', () => {
    const c = fakeClock(new Date('2026-01-01T00:00:00Z'));
    expect(c.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
    c.advance(1000);
    expect(c.now().toISOString()).toBe('2026-01-01T00:00:01.000Z');
    c.set('2027-05-05T10:00:00Z');
    expect(c.now().toISOString()).toBe('2027-05-05T10:00:00.000Z');
    expect(fakeClock().now().getTime()).toBe(0);
  });

  it('fakeClock hands out copies, so callers cannot move time', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const c = fakeClock(start);
    start.setFullYear(2000);
    c.now().setFullYear(1990);
    expect(c.now().toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('fakeClock rejects invalid dates', () => {
    expect(() => fakeClock('not a date')).toThrow(RangeError);
    expect(() => fakeClock(0).set('nope')).toThrow(RangeError);
  });
});

describe('Logger', () => {
  afterEach(() => vi.restoreAllMocks());

  const capture = (level?: LogLevel) => {
    const lines: { level: LogLevel; record: Record<string, unknown> }[] = [];
    const logger = createLogger({
      ...(level ? { level } : {}),
      clock: fakeClock('2026-01-01T00:00:00Z'),
      sink: (l, line) => lines.push({ level: l, record: JSON.parse(line) as Record<string, unknown> }),
    });
    return { logger, lines };
  };

  it('writes one JSON object per line with level, message, time and context', () => {
    const { logger, lines } = capture();
    logger.info('user.created', { userId: 1 });
    expect(lines).toEqual([
      { level: 'info', record: { userId: 1, level: 'info', message: 'user.created', time: '2026-01-01T00:00:00.000Z' } },
    ]);
  });

  it('drops lines below the minimum level', () => {
    const { logger, lines } = capture('warn');
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    expect(lines.map((l) => l.level)).toEqual(['warn', 'error']);
  });

  it('context cannot overwrite the reserved fields', () => {
    const { logger, lines } = capture();
    logger.error('real', { message: 'fake', level: 'debug' });
    expect(lines[0]?.record).toMatchObject({ message: 'real', level: 'error' });
  });

  it('serializes errors, bigints and cycles', () => {
    const { logger, lines } = capture();
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic['self'] = cyclic;
    logger.error('x', { error: new TypeError('bad'), big: 10n, cyclic });
    const r = lines[0]?.record;
    expect(r?.['error']).toMatchObject({ name: 'TypeError', message: 'bad' });
    expect(r?.['big']).toBe('10');
    expect(r?.['cyclic']).toEqual({ a: 1, self: '[Circular]' });
  });

  it('child loggers add their context', () => {
    const { logger, lines } = capture();
    logger.child({ requestId: 'r1' }).child({ user: 2 }).warn('w', { extra: true });
    expect(lines[0]?.record).toMatchObject({ requestId: 'r1', user: 2, extra: true });
  });

  it('writes to console by level by default', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createLogger({ context: { app: 'x' } });
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    expect(log).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(error.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toMatchObject({ app: 'x', level: 'error', message: 'e' });
    expect(typeof line['time']).toBe('string');
  });
});

describe('Logger redaction (SEC-003)', () => {
  const SECRET = 'S3cr3t-zzz';
  const run = (context: Record<string, unknown>, message = 'm', redact?: (RegExp | string)[]) => {
    const lines: string[] = [];
    createLogger({ ...(redact ? { redact } : {}), sink: (_l, line) => lines.push(line) }).info(message, context);
    return lines[0] ?? '';
  };

  it.each([
    ['password', { input: { password: SECRET } }],
    ['password_confirmation', { password_confirmation: SECRET }],
    ['Authorization (any case)', { headers: { Authorization: SECRET } }],
    ['cookie', { headers: { cookie: SECRET } }],
    ['set-cookie', { 'set-cookie': SECRET }],
    ['token', { token: SECRET }],
    ['csrf_token', { csrf_token: SECRET }],
    ['*_TOKEN env var', { SOLOBRAND_APP_TOKEN: SECRET }],
    ['api_key / api-key / apiKey', { api_key: SECRET, 'api-key': SECRET, apiKey: SECRET }],
    ['client_secret', { client_secret: SECRET }],
    ['x-csrf-token', { 'x-csrf-token': SECRET }],
    ['inside arrays', { list: [{ password: SECRET }] }],
  ])('redacts %s at any depth', (_what, context) => {
    const line = run(context);
    expect(line).not.toContain(SECRET);
    expect(line).toContain('[REDACTED]');
  });

  it('redacts Bearer/Basic credentials inside strings, including the message and errors', () => {
    expect(run({ note: `got Bearer ${SECRET} from client` })).not.toContain(SECRET);
    expect(run({}, `auth Basic ${SECRET}`)).not.toContain(SECRET);
    expect(run({ error: new Error(`bad Bearer ${SECRET}`) })).not.toContain(SECRET);
  });

  it('keeps non-secret fields and the reserved fields', () => {
    const rec = JSON.parse(run({ email: 'a@b.co', tokens: 3 }, 'login')) as Record<string, unknown>;
    expect(rec).toMatchObject({ email: 'a@b.co', tokens: 3, message: 'login', level: 'info' });
  });

  it('extra patterns extend the defaults (strings match the exact key, case-insensitive)', () => {
    const line = run({ ssn: SECRET, pin: SECRET, password: SECRET, ok: 'visible' }, 'm', ['SSN', /^pin$/]);
    expect(line).not.toContain(SECRET);
    expect(line).toContain('visible');
  });

  it('child loggers keep redacting', () => {
    const lines: string[] = [];
    createLogger({ sink: (_l, line) => lines.push(line) }).child({ token: SECRET }).warn('w');
    expect(lines[0]).not.toContain(SECRET);
  });
});
