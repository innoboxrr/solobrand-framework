/** T-SE-3, T-SE-5, T-BR-5, T-ST-2 — what `sb new` gives an app before anyone writes a line. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApplication } from '@solobrand/core';
import { storageToken } from '@solobrand/storage';
import { providers } from '../../../templates/app/bootstrap/app.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../templates/app/${p}`, import.meta.url).href), 'utf8');
const fakeD1 = { prepare() {} };
const fakeR2 = { put() {}, get() {}, head() {}, delete() {}, list() {} };

function storageWith(key: string): unknown {
  const app = createApplication({ env: { DB: fakeD1, FILES: fakeR2, APP_KEY: key }, sections: [] });
  // The template's own storage provider (storageProvider() of @solobrand/storage, as bootstrap/app.ts lists it).
  const storage = providers().find((p) => p.name === 'storage');
  if (storage === undefined) throw new Error('the template registers no storage provider');
  void storage.register(app);
  try {
    return app.make(storageToken);
  } catch (e) {
    return (e as { messageKey?: string }).messageKey;
  }
}

describe('static frontend headers (T-BR-5)', () => {
  const headers = read('web/public/_headers');
  it('the SPA (login page included) is served with CSP, frame-ancestors none and nosniff', () => {
    expect(headers).toMatch(/^\/\*/m);
    expect(headers).toMatch(/Content-Security-Policy:.*frame-ancestors 'none'/);
    expect(headers).toMatch(/Content-Security-Policy:.*script-src 'self'(;|$)/m);
    expect(headers).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(headers).toMatch(/X-Content-Type-Options: nosniff/);
  });
});

describe('secrets in the template (T-SE-5)', () => {
  it('.dev.vars and .env are git-ignored; wrangler.jsonc holds no secret', () => {
    const ignore = read('.gitignore');
    expect(ignore).toMatch(/^\.dev\.vars$/m);
    expect(ignore).toMatch(/^\.env$/m);
    expect(read('wrangler.jsonc')).not.toMatch(/"[A-Z_]*(KEY|TOKEN|SECRET)[A-Z_]*"\s*:/);
  });

  it('a short APP_KEY is refused before storage is built', () => {
    expect(storageWith('short')).toBe('storage.errors.app_key_missing');
  });

  // SEC-012 (Fixed): the example's placeholder is `CHANGE_ME`, and the provider accepts only
  // base64url of ≥ 32 random bytes — a sentence of the right length is refused too.
  it('SEC-012: the placeholder APP_KEY from .dev.vars.example is refused', () => {
    const placeholder = /^APP_KEY=(\S*)/m.exec(read('.dev.vars.example'))?.[1] ?? '';
    expect(storageWith(placeholder)).toBe('storage.errors.app_key_missing');
    expect(storageWith('change-me-to-32-or-more-random-characters')).toBe('storage.errors.app_key_missing');
    expect(storageWith('a'.repeat(64))).toBe('storage.errors.app_key_missing');
  });

  it('SEC-012: a random 32-byte base64url key is accepted', () => {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(storageWith(key)).not.toBe('storage.errors.app_key_missing');
  });
});

describe('SEC-012 verify', () => {
  it.each(['CHANGE_ME', 'change-me-to-32-or-more-random-characters-please', 'your-app-key-goes-here-your-app-key-goes-here', 'A'.repeat(64), 'abababababababababababababababababababababab'])(
    'APP_KEY %j is refused',
    (key) => {
      expect(storageWith(key)).toBe('app.errors.app_key_missing');
    },
  );
});
