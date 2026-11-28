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
