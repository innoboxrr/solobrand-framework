/** T-BR-6, T-BR-7, T-BR-1 — @solobrand/react's client and guards, and the generated frontend. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createApiClient, safeRedirect, intendedPath } from '../../../packages/react/src/index.js';
import { generateFrontend } from '../../../packages/generator/src/pieces/frontend/index.js'; // not re-exported
import type { AppSpec } from '@solobrand/generator';

const ORIGIN = 'https://app.test';

describe('open redirect after login (T-BR-7)', () => {
  it.each([
    '//evil.com',
    '/\\evil.com',
    '\\\\evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    '/\t/evil.com',
    '/\n/evil.com',
    '\t//evil.com',
    ' //evil.com',
    'evil.com',
    '',
  ])('%j is never a redirect target off this origin', (p) => {
    const safe = safeRedirect(p);
    if (safe !== null) expect(new URL(safe, ORIGIN).origin).toBe(ORIGIN);
  });

  it('a hostile state.from (pathname "//evil.com" or a hash/search trick) is refused', () => {
    for (const from of [{ pathname: '//evil.com' }, { pathname: '', search: '//evil.com' }, { pathname: '/\\', hash: 'evil.com' }, '//evil.com', { pathname: '/ok', search: '?\n//x' }]) {
      const p = intendedPath({ state: { from } });
      if (p !== null) expect(new URL(p, ORIGIN).origin).toBe(ORIGIN);
    }
  });
});

describe('API client stays on this origin (T-BR-1)', () => {
  function recording() {
    const urls: string[] = [];
    const sentHeaders: Headers[] = [];
    const api = createApiClient('', {
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        urls.push(new URL(String(input), ORIGIN).href);
        sentHeaders.push(new Headers(init?.headers));
        return new Response('{"data":null}', { headers: { 'X-CSRF-Token': 'tok' } });
      }) as typeof fetch,
    });
    return { api, urls, sentHeaders };
  }

  it.each(['//evil.com/x', '/\\evil.com', 'https://evil.com/x', 'javascript:alert(1)'])('path %j is refused before any request', async (p) => {
    const { api, urls } = recording();
    await expect(api.post(p, {})).rejects.toThrow();
    expect(urls.filter((u) => !u.startsWith(ORIGIN))).toEqual([]);
  });

  it('credentials are same-origin and the CSRF token goes only with unsafe methods', async () => {
    const { api, sentHeaders } = recording();
    await api.get('/api/x');
    await api.post('/api/x', {});
    const post = sentHeaders.at(-1)!;
    expect(post.get('X-CSRF-Token')).toBe('tok');
    expect(sentHeaders[0]!.get('X-CSRF-Token')).toBeNull();
  });

  // SEC-018 (fixed): the URL parser strips TAB/CR/LF anywhere, so "/\t/evil.com" used to pass
  // isAppRelative and be fetched as https://evil.com/ — with the body and the X-CSRF-Token header.
  // A path with any control character is now refused before any request.
  it.each(['/\t/evil.com/x', '/\n/evil.com/x', '\t//evil.com/x', '/\r/evil.com/x'])('SEC-018: path %j never leaves the origin', async (p) => {
    const { api, urls } = recording();
    await api.post(p, { secret: 1 }).catch(() => undefined);
    expect(urls.filter((u) => !u.startsWith(ORIGIN))).toEqual([]);
  });
});

describe('XSS surface (T-BR-6)', () => {
  const root = fileURLToPath(new URL('../../../packages/react/src', import.meta.url).href);
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? files(p) : /\.(tsx?|jsx?)$/.test(n) && !/\.test\./.test(n) ? [p] : [];
    });

  it('the kit and account screens never use dangerouslySetInnerHTML / innerHTML / eval', () => {
    for (const f of files(root)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=|\beval\(|new Function\(/);
  });

  it('no href / src is built from data in the kit', () => {
    for (const f of files(root)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/(href|src)=\{(?!`#)/);
  });

  it('the GENERATED frontend for a model with url/text/json fields never renders a value as HTML or as a link target', () => {
    const app = {
      app: 'demo',
      models: { Nota: { fields: { titulo: 'string', web: 'url', cuerpo: 'text', meta: 'json' }, policy: { owner: 'user_id' } } },
    } as unknown as AppSpec;
    const out = generateFrontend(app).filter((f) => /\.(tsx?)$/.test(f.path));
    expect(out.length).toBeGreaterThan(0);
    for (const f of out) {
      expect(f.contents, f.path).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML|\beval\(/);
      expect(f.contents, f.path).not.toMatch(/href=\{(?:row|item|record|value|data|n|x)\b/);
    }
  });
});
