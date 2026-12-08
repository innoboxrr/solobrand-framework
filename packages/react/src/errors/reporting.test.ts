// @vitest-environment jsdom
/** P24-139: the browser side — what breaks is posted once, without cookies or the page's query. */
import { afterEach, describe, expect, it } from 'vitest';
import { installErrorReporting, reportError } from './reporting.js';

function capture() {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  return { calls, fetch: f };
}

let off: (() => void) | null = null;
afterEach(() => {
  off?.();
  off = null;
});

describe('installErrorReporting', () => {
  it('posts window errors to /api/client-errors without cookies, the page without its query', () => {
    window.history.replaceState(null, '', '/reset-password?token=SECRET#x');
    const c = capture();
    off = installErrorReporting({ fetch: c.fetch, release: 'r1' });
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new TypeError('boom'), filename: 'https://x.test/a.js', lineno: 3, colno: 9 }));
    expect(c.calls).toHaveLength(1);
    expect(c.calls[0]?.url).toBe('/api/client-errors');
    expect(c.calls[0]?.init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit' });
    expect(c.calls[0]?.body).toMatchObject({ kind: 'error', message: 'boom', name: 'TypeError', source: 'https://x.test/a.js', line: 3, column: 9, release: 'r1', page: `${location.origin}/reset-password` });
    expect(JSON.stringify(c.calls[0]?.body)).not.toContain('SECRET');
  });

  it('unhandled rejections; each distinct error once; at most maxReports; resource errors ignored', () => {
    const c = capture();
    off = installErrorReporting({ fetch: c.fetch, maxReports: 2, endpoint: '/x' });
    const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
    Object.defineProperty(rejection, 'reason', { value: new Error('nope') });
    window.dispatchEvent(rejection);
    window.dispatchEvent(rejection);
    window.dispatchEvent(new Event('error'));
    reportError('a string');
    reportError({ code: 1 }, 'react');
    expect(c.calls.map((x) => [x.url, x.body['kind'], x.body['message']])).toEqual([
      ['/x', 'unhandledrejection', 'nope'],
      ['/x', 'manual', 'a string'],
    ]);
  });

  it('filter drops a report; reportError before install or after uninstall does nothing; a failing fetch never throws', async () => {
    const c = capture();
    reportError(new Error('early'));
    off = installErrorReporting({ fetch: c.fetch, filter: (r) => !r.message.includes('extension') });
    reportError(new Error('from an extension'));
    reportError(new Error('kept'));
    off();
    off = null;
    reportError(new Error('late'));
    expect(c.calls.map((x) => x.body['message'])).toEqual(['kept']);
    off = installErrorReporting({ fetch: (async () => Promise.reject(new Error('offline'))) as unknown as typeof fetch });
    expect(() => reportError(new Error('x'))).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });
});
