/** A person's browser for the OAuth pages: it keeps cookies and submits the forms it was shown. */
import { APP, PASSWORD, type World } from './world.test-helper.js';

export const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
export const VERIFIER = 'v'.repeat(43);

const unescape = (s: string): string => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

export interface Shown {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  /** Where the page (or a redirect) sends the browser next, outside the app. */
  readonly goTo: URL | null;
}

export class Browser {
  readonly cookies = new Map<string, string>();
  constructor(
    private readonly w: World,
    readonly origin = APP,
  ) {}

  async open(path: string, init: { method?: string; form?: readonly (readonly [string, string])[]; headers?: Record<string, string> } = {}): Promise<Shown> {
    const headers = new Headers({ 'Accept-Language': 'en', ...(this.cookies.size > 0 ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) });
    const post = init.method === 'POST';
    if (post) {
      headers.set('Origin', this.origin);
      headers.set('Content-Type', 'application/x-www-form-urlencoded');
    }
    for (const [k, v] of Object.entries(init.headers ?? {})) {
      if (v === '') headers.delete(k);
      else headers.set(k, v);
    }
    const res = await this.w.fetch(new Request(new URL(path, this.origin), { method: init.method ?? 'GET', headers, redirect: 'manual', ...(post ? { body: new URLSearchParams((init.form ?? []).map(([k, v]) => [k, v])).toString() } : {}) }));
    for (const line of res.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const at = pair.indexOf('=');
      if (/Max-Age=0/i.test(line)) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const location = res.headers.get('Location');
    if (location !== null && new URL(location, this.origin).origin === this.origin) return this.open(location);
    const text = await res.text();
    const refresh = /http-equiv="refresh" content="0;url=([^"]*)"/.exec(text)?.[1];
    return { status: res.status, headers: res.headers, text, goTo: location !== null ? new URL(location) : refresh !== undefined ? new URL(unescape(refresh)) : null };
  }

  /** Submits the page's form as a person would: its hidden fields, its ticked boxes, one button. */
  submit(shown: Shown, decision: string, fields: Readonly<Record<string, string>> = {}, untick: readonly string[] = []): Promise<Shown> {
    const form: [string, string][] = [];
    for (const m of shown.text.matchAll(/<input type="(hidden|checkbox)" name="([^"]*)" value="([^"]*)"/g)) {
      if (m[1] === 'checkbox' && untick.includes(m[3] ?? '')) continue;
      form.push([m[2] ?? '', unescape(m[3] ?? '')]);
    }
    for (const [k, v] of Object.entries(fields)) form.push([k, v]);
    form.push(['decision', decision]);
    return this.open(unescape(/<form method="post" action="([^"]*)"/.exec(shown.text)?.[1] ?? '/'), { method: 'POST', form });
  }

  signIn(shown: Shown, email: string, password = PASSWORD): Promise<Shown> {
    return this.submit(shown, 'login', { email, password });
  }
}
