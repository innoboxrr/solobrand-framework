/** T-SE-3, T-SE-5, T-BR-5, T-ST-2 — what `sb new` gives an app before anyone writes a line. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApplication } from '@solobrand/core';
import { storageToken } from '@solobrand/storage';
import { DatabaseServiceProvider } from '../../../templates/app/app/providers/DatabaseServiceProvider.js';

const read = (p: string) => readFileSync(fileURLToPath(new URL(`../../../templates/app/${p}`, import.meta.url).href), 'utf8');
const fakeD1 = { prepare() {} };
const fakeR2 = { put() {}, head() {} };

function storageWith(key: string): unknown {
  const app = createApplication({ env: { DB: fakeD1, FILES: fakeR2, APP_KEY: key }, sections: [] });
  new DatabaseServiceProvider().register(app);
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
    expect(storageWith('short')).toBe('app.errors.app_key_missing');
  });

  // SEC-013: the example's placeholder is 42 characters, so the length check accepts it; an app
  // that ships it signs storage URLs with a key printed in every generated repository.
  it.fails('SEC-013: the placeholder APP_KEY from .dev.vars.example is refused', () => {
    const placeholder = /APP_KEY=(\S+)/.exec(read('.dev.vars.example'))?.[1] ?? '';
    expect(placeholder.length).toBeGreaterThanOrEqual(32);
    expect(storageWith(placeholder)).toBe('app.errors.app_key_missing');
  });
});
