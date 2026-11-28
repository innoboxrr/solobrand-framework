/**
 * The test client: a browser in a box. Each request goes straight through the
 * Kernel's `fetch`; cookies persist between calls; the CSRF token is read from
 * where the app hands it out and echoed on unsafe methods, as the React kit does.
 */
import type { Application } from '@solobrand/core';
import type { Database } from '@solobrand/db';
import type { Kernel, Principal } from '@solobrand/http';
import { encodeTestPrincipal, TEST_KEY_HEADER, TEST_PRINCIPAL_HEADER, TESTING_KEY } from './hook.js';
import type { TestApp, TestResponse } from './index.js';

export const BASE_URL = 'https://app.test';
export const CSRF_HEADER = 'x-csrf-token';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface StoredCookie {
  value: string;
  path: string;
  expiresAt: number | null;
}

/** A minimal RFC 6265 jar for one origin: name+path keyed, Max-Age/Expires honoured. */
export class CookieJar {
  private readonly cookies = new Map<string, StoredCookie & { name: string }>();

  store(setCookie: string, now = Date.now()): void {
    const [pair = '', ...attributes] = setCookie.split(';');
    const eq = pair.indexOf('=');
    if (eq <= 0) return;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    let path = '/';
    let expiresAt: number | null = null;
    for (const attribute of attributes) {
      const [rawKey = '', ...rest] = attribute.split('=');
      const key = rawKey.trim().toLowerCase();
      const attrValue = rest.join('=').trim();
      if (key === 'path' && attrValue.startsWith('/')) path = attrValue;
      else if (key === 'max-age') {
        const seconds = Number(attrValue);
        if (Number.isFinite(seconds)) expiresAt = now + seconds * 1000;
      } else if (key === 'expires' && expiresAt === null) {
        const at = Date.parse(attrValue);
        if (!Number.isNaN(at)) expiresAt = at;
      }
    }
    const id = `${name};${path}`;
    if (expiresAt !== null && expiresAt <= now) this.cookies.delete(id);
    else this.cookies.set(id, { name, value, path, expiresAt });
  }

  /** The `Cookie` header for a path, or null when nothing applies. */
  header(path: string, now = Date.now()): string | null {
    const parts: string[] = [];
    for (const [id, cookie] of this.cookies) {
      if (cookie.expiresAt !== null && cookie.expiresAt <= now) {
        this.cookies.delete(id);
        continue;
      }
      if (path === cookie.path || path.startsWith(cookie.path.endsWith('/') ? cookie.path : `${cookie.path}/`) || cookie.path === '/') {
        parts.push(`${cookie.name}=${cookie.value}`);
      }
    }
    return parts.length === 0 ? null : parts.join('; ');
  }

  get(name: string): string | null {
    for (const cookie of this.cookies.values()) if (cookie.name === name) return cookie.value;
    return null;
  }

  names(): string[] {
    return [...new Set([...this.cookies.values()].map((c) => c.name))];
  }
}

/** A response whose body can be read any number of times (assertions read it again). */
export class BufferedResponse implements TestResponse {
  constructor(
    readonly status: number,
    readonly headers: Headers,
    private readonly body: string,
  ) {}

  async text(): Promise<string> {
    return this.body;
  }

  async json<T = unknown>(): Promise<T> {
    try {
      return JSON.parse(this.body) as T;
    } catch {
      throw new Error(`@solobrand/testing: response (${this.status}) is not JSON: ${this.body.slice(0, 200)}`);
    }
  }
}

/** Shared by a TestApp and every `anotherClient()` of it. */
export interface Runtime {
  readonly kernel: Kernel;
  readonly env: Readonly<Record<string, unknown>>;
  readonly db: Database;
  readonly app: () => Application;
}

function csrfFromCookies(jar: CookieJar): string | null {
  for (const name of jar.names()) {
    if (/csrf|xsrf/i.test(name)) {
      const raw = jar.get(name);
      if (raw !== null && raw !== '') {
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      }
    }
  }
  return null;
}

function csrfFromBody(body: string, contentType: string | null): string | null {
  if (contentType === null || !contentType.includes('json')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  for (const holder of ['meta', 'data']) {
    const node = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>)[holder] : undefined;
    if (typeof node === 'object' && node !== null) {
      for (const key of ['csrfToken', 'csrf_token', 'csrf']) {
        const value = (node as Record<string, unknown>)[key];
        if (typeof value === 'string' && value !== '') return value;
      }
    }
  }
  return null;
}

export class TestClient implements TestApp {
  private readonly jar = new CookieJar();
  private csrf: string | null = null;
  private principal: Principal | null = null;

  constructor(private readonly runtime: Runtime) {}

  get app(): Application {
    return this.runtime.app();
  }

  get db(): Database {
    return this.runtime.db;
  }

  /** The CSRF token this client will send next (null until the app handed one out). */
  get csrfToken(): string | null {
    return this.csrf;
  }

  /** The cookie jar (read it in tests: `client.cookies.get('__Host-sb_session')`). */
  get cookies(): CookieJar {
    return this.jar;
  }

  actingAs(user: { id: number; email: string }, options: { via?: Principal['via']; scopes?: readonly string[] } = {}): TestApp {
    const via = options.via ?? 'session';
    const record = user as { id: number; email: string; emailVerifiedAt?: unknown; email_verified_at?: unknown };
    const verified = record.emailVerifiedAt !== undefined ? record.emailVerifiedAt : record.email_verified_at;
    this.principal = {
      id: user.id,
      email: user.email,
      emailVerifiedAt: verified === undefined ? new Date().toISOString() : typeof verified === 'string' ? verified : null,
      via,
      scopes: via === 'token' ? [...(options.scopes ?? [])] : options.scopes !== undefined ? [...options.scopes] : '*',
    };
    return this;
  }

  anotherClient(): TestApp {
    return new TestClient(this.runtime);
  }

  async request(path: string, init: RequestInit & { json?: unknown } = {}): Promise<TestResponse> {
    const { json, ...rest } = init;
    const url = new URL(path, BASE_URL);
    const method = (rest.method ?? (json !== undefined ? 'POST' : 'GET')).toUpperCase();
    const headers = new Headers(rest.headers);
    let body = rest.body;
    if (json !== undefined) {
      body = JSON.stringify(json);
      if (!headers.has('content-type')) headers.set('content-type', 'application/json');
    }
    if (!headers.has('accept')) headers.set('accept', 'application/json');
    const cookie = this.jar.header(url.pathname);
    if (cookie !== null && !headers.has('cookie')) headers.set('cookie', cookie);
    if (UNSAFE.has(method)) {
      if (!headers.has('origin')) headers.set('origin', url.origin);
      if (!headers.has('sec-fetch-site')) headers.set('sec-fetch-site', 'same-origin');
      if (this.csrf !== null && !headers.has(CSRF_HEADER)) headers.set(CSRF_HEADER, this.csrf);
    }
    if (this.principal !== null) {
      headers.set(TEST_PRINCIPAL_HEADER, encodeTestPrincipal(this.principal));
      const key = this.runtime.env[TESTING_KEY];
      if (typeof key === 'string') headers.set(TEST_KEY_HEADER, key);
    }
    const request = new Request(url, { ...rest, method, headers, body: body ?? null });

    const pending: Promise<unknown>[] = [];
    const execution = {
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
      passThroughOnException: () => {},
      props: {},
    } as unknown as ExecutionContext;

    const response = await this.runtime.kernel.fetch(request, this.runtime.env, execution);
    const text = await response.text();
    // Like a Worker, background work finishes; unlike one, the test waits for it.
    await Promise.allSettled(pending);

    for (const setCookie of response.headers.getSetCookie()) this.jar.store(setCookie);
    this.csrf = response.headers.get(CSRF_HEADER) ?? csrfFromCookies(this.jar) ?? csrfFromBody(text, response.headers.get('content-type')) ?? this.csrf;
    return new BufferedResponse(response.status, response.headers, text);
  }
}
