/** Configuration is validated at boot: a bad value names its path. */
import { describe, expect, it } from 'vitest';
import { createApp } from '../bootstrap/app.js';
import spec from '../app.json';
import { authConfig } from '../config/auth.js';
import { configSections } from '../config/index.js';
import en from '../lang/en.json';
import es from '../lang/es.json';

describe('config', () => {
  it('boots with the local defaults', () => {
    expect(() => createApp({ APP_URL: 'http://localhost:8787' })).not.toThrow();
    expect(configSections.map((s) => s.key)).toEqual(['app', 'auth', 'cors', 'database']);
  });

  it('auth.registration of app.json reaches the auth provider (anything but open closes /auth/register)', () => {
    const declared = (spec as { auth?: { registration?: string } }).auth?.registration ?? 'open';
    expect(createApp({ APP_URL: 'http://localhost:8787' }).config.section(authConfig).registration).toBe(declared);
  });

  it('the password policy comes from config/auth.ts (never below 8)', () => {
    const passwords = createApp({ APP_URL: 'http://localhost:8787' }).config.section(authConfig).passwords;
    expect(passwords.minLength).toBeGreaterThanOrEqual(8);
    expect(typeof passwords.rejectCommon).toBe('boolean');
  });

  it('refuses a plain-http public URL', () => {
    expect(() => createApp({ APP_URL: 'http://example.com' })).toThrow();
  });

  it('refuses a CORS origin that is not exact', () => {
    expect(() => createApp({ CORS_ORIGINS: 'https://example.com/path' })).toThrow();
  });
});

describe('lang', () => {
  it('es and en have the same keys', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
  });
});
