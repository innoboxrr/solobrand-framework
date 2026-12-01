/**
 * AUD-37: the negative corpus. Every shape below carries the same secret; none may reach
 * a log line. And the positive corpus: what is not a secret stays readable.
 */
import { describe, expect, it } from 'vitest';
import { createLogger, isSecretKey, redactString, REDACTED, SECRET_KEY_PATTERN } from './index.js';

const SECRET = 'S3cr3t-zz9QxV';

function line(context: Record<string, unknown>, message = 'm'): string {
  const lines: string[] = [];
  createLogger({ sink: (_l, l) => lines.push(l) }).info(message, context);
  return lines[0] ?? '';
}

// Keys: camelCase, snake_case, kebab-case, dotted, acronyms, plurals, no separators.
const SECRET_KEYS = [
  'password', 'newPassword', 'current_password', 'password_confirmation', 'passwd', 'passphrase', 'pwd', 'pass', 'contraseña', 'clave',
  'token', 'tokens', 'refreshTokens', 'tokenHash', 'access_token', 'accesstoken', 'idToken', 'XCSRFToken', 'x-csrf-token', 'SOLOBRAND_APP_TOKEN',
  'secret', 'client_secret', 'clientSecret', 'secrets', 'AWS_SECRET_ACCESS_KEY', 'secretKey',
  'jwt', 'jwtToken', 'credential', 'credentials', 'googleCredentials',
  'otp', 'otpCode', 'otp_code', 'pin',
  'auth', 'authorization', 'Authorization', 'x-auth-token', 'authCode',
  'cookie', 'Cookie', 'set-cookie', 'cookies',
  'api_key', 'api-key', 'apiKey', 'APIKey', 'X-Api-Key', 'apikey',
  'csrf', 'xsrf_token', 'session_id', 'sessionId', 'sb_session_id', 'sessionid',
  'private_key', 'privateKey', 'signature', 'X-Amz-Signature', 'sig', 'accessKey',
];

// Strings that embed the secret.
const SECRET_STRINGS = [
  `Bearer ${SECRET}`,
  `auth Basic ${SECRET}`,
  `cookie: __Host-sb_session=${SECRET}`,
  `GET https://api.example.com/v1/x?api_key=${SECRET}&page=2`,
  `https://s3.example.com/obj?X-Amz-Algorithm=AWS4&X-Amz-Credential=${SECRET}&X-Amz-Signature=${SECRET}`,
  `/callback?state=1&access_key=${SECRET}`,
  `/reset#token=${SECRET}`,
  `/oauth?code=${SECRET}`,
  `email=a%40b.co&password=${SECRET}`,
  `postgres://app:${SECRET}@db.internal:5432/main`,
  `https://${SECRET}@github.com/org/repo.git`,
  `request body {"email":"a@b.co","password":"${SECRET}"}`,
  `{"refresh_token": "${SECRET}", "expires_in": 3600}`,
  `{"user":{"apiKey":"${SECRET}"}}`,
  `{"otpCode":"${SECRET}"}`,
  `outer {"body":"{\\"token\\":\\"${SECRET}\\"}"}`,
  `{"note":"a \\"quoted\\" word","secret":"${SECRET}"}`,
];

describe('AUD-37: no secret shape reaches a log line', () => {
  it.each(SECRET_KEYS)('key %s is redacted at any depth', (key) => {
    for (const value of [SECRET, [SECRET], { v: SECRET }]) {
      const out = line({ top: { [key]: value }, [key]: value });
      expect(out).not.toContain(SECRET);
      expect(out).toContain(REDACTED);
    }
  });

  it.each(SECRET_STRINGS)('string %s is redacted, in a field, in the message and in an Error', (text) => {
    expect(line({ note: text })).not.toContain(SECRET);
    expect(line({}, text)).not.toContain(SECRET);
    expect(line({ error: new Error(text) })).not.toContain(SECRET);
  });

  it('numeric secrets are redacted too (pin, otp), except token counts', () => {
    const out = JSON.parse(line({ pin: 482913, otp: 551204, tokens: 3, max_tokens: 1000, input_tokens: 12 })) as Record<string, unknown>;
    expect(out).toMatchObject({ pin: REDACTED, otp: REDACTED, tokens: 3, max_tokens: 1000, input_tokens: 12 });
    expect(redactString('{"pin":482913,"tokens":3}')).toBe(`{"pin":"${REDACTED}","tokens":3}`);
  });

  it('URL userinfo keeps the user, query params keep their names', () => {
    expect(redactString(`postgres://app:${SECRET}@h/db`)).toBe(`postgres://app:${REDACTED}@h/db`);
    expect(redactString(`/x?api_key=${SECRET}&page=2`)).toBe(`/x?api_key=${REDACTED}&page=2`);
  });
});

describe('AUD-37: what is not a secret stays readable', () => {
  it.each(['author', 'authorId', 'passenger', 'secretary', 'pinned', 'email', 'id', 'code', 'tokenizer', 'session', 'key', 'optional'])(
    '%s is not a secret key',
    (key) => {
      expect(isSecretKey(key)).toBe(false);
      expect(line({ [key]: 'visible-value' })).toContain('visible-value');
    },
  );

  it('ordinary strings and URLs are untouched', () => {
    for (const text of ['https://example.com/a?page=2&q=bookings', 'mailto:a@b.co', '{"email":"a@b.co","count":2}', 'user a@b.co signed in']) {
      expect(redactString(text)).toBe(text);
    }
  });

  it('SECRET_KEY_PATTERN keeps its test(key) for @solobrand/platform', () => {
    expect(SECRET_KEY_PATTERN.test('refreshTokens')).toBe(true);
    expect(SECRET_KEY_PATTERN.test('author')).toBe(false);
  });
});
