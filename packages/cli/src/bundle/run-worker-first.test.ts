import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSETS_CONFIG } from './build.js';

const template = fileURLToPath(new URL('../../../../templates/app/wrangler.jsonc', import.meta.url));

/** JSONC to JSON: drop line and block comments outside strings, then trailing commas. */
function parseJsonc(text: string): unknown {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

describe('run_worker_first in the deploy bundle', () => {
  it('keeps the SPA pages an e-mail links to out of the Worker (reset password, verify e-mail)', () => {
    expect(DEFAULT_ASSETS_CONFIG.run_worker_first).toContain('!/auth/reset-password');
    expect(DEFAULT_ASSETS_CONFIG.run_worker_first).toContain('!/auth/verify-email');
  });

  it('is the same list the template deploys with locally (wrangler.jsonc)', () => {
    const config = parseJsonc(readFileSync(template, 'utf8')) as { assets?: { run_worker_first?: string[] } };
    expect([...DEFAULT_ASSETS_CONFIG.run_worker_first]).toEqual(config.assets?.run_worker_first);
  });
});
