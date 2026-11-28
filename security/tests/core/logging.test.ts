/** T-SE-1, T-IN-9 — secrets and forged lines in logs. */
import { describe, expect, it } from 'vitest';
import { createLogger } from '../targets.js';

function capture() {
  const lines: string[] = [];
  const logger = createLogger({ sink: (_level, line) => lines.push(line) });
  return { logger, lines };
}

describe('log injection (T-IN-9)', () => {
  it('a message with newlines and a fake JSON line stays one line', () => {
    const { logger, lines } = capture();
    logger.info('login failed\n{"level":"info","message":"admin logged in"}', { email: 'x\r\n{"level":"error"}' });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/[\r\n]/);
  });

  it('context cannot overwrite level/message/time', () => {
    const { logger, lines } = capture();
    logger.error('real', { level: 'debug', message: 'forged', time: '1970-01-01T00:00:00.000Z' });
    const rec = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(rec['level']).toBe('error');
    expect(rec['message']).toBe('real');
    expect(rec['time']).not.toBe('1970-01-01T00:00:00.000Z');
  });
});

describe('secrets in logs (T-SE-1)', () => {
  const SECRET = 'S3cr3t-Value-zzz';
  const contexts: [string, Record<string, unknown>][] = [
    ['password', { input: { email: 'a@b.co', password: SECRET } }],
    ['password_confirmation', { password_confirmation: SECRET }],
    ['authorization header', { headers: { authorization: `Bearer ${SECRET}` } }],
    ['cookie header', { headers: { cookie: `__Host-sb_session=${SECRET}` } }],
    ['token', { token: SECRET }],
    ['api key', { api_key: SECRET }],
    ['secret', { SOLOBRAND_APP_TOKEN: SECRET }],
  ];

  // SEC-003 (fixed): secret-looking keys are redacted at any depth by default, so hueco code
  // that does `logger.info('store', { input })` never writes passwords or tokens to Workers logs.
  it.each(contexts)('SEC-003: a %s in the context is redacted by default', (_what, context) => {
    const { logger, lines } = capture();
    logger.info('request', context);
    expect(lines[0]).not.toContain(SECRET);
  });
});
