import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_SESSION_COOKIE } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { BUYER_COOKIE, BUYER_NEXT_COOKIE, DEVICE_COOKIE, FRAMEWORK_COOKIES, IDENTITY_COOKIE, SESSION_COOKIE } from './cookies.js';
import { DEFAULT_SESSION_CONFIG } from './sessions/manager.js';

const here = fileURLToPath(new URL('.', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('FRAMEWORK_COOKIES (P26-22-P6, SB·6)', () => {
  it('holds every cookie auth and buyers set, and the session default everyone uses', () => {
    expect(FRAMEWORK_COOKIES).toEqual(expect.arrayContaining([SESSION_COOKIE, IDENTITY_COOKIE, DEVICE_COOKIE, BUYER_COOKIE, BUYER_NEXT_COOKIE]));
    expect(DEFAULT_SESSION_CONFIG.cookie).toBe(SESSION_COOKIE);
    // @solobrand/http sits below auth and keeps its own name for the CSRF check: it must be the same.
    expect(DEFAULT_SESSION_COOKIE).toBe(SESSION_COOKIE);
    expect(Object.isFrozen(FRAMEWORK_COOKIES)).toBe(true);
  });

  it('no cookie name is written as a literal outside cookies.ts (auth and buyers)', () => {
    const literal = /['"`](?:__Host-|__Secure-)?sb_(?:session|identity|device|buyer|buyer_next)['"`]/;
    // Comments may name them; code may not.
    const code = (path: string): string => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const offenders = [...sources(here), ...sources(join(here, '../../buyers/src'))].filter((path) => !path.endsWith('cookies.ts') && literal.test(code(path)));
    expect(offenders).toEqual([]);
  });
});
