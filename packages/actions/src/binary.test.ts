import { FRAMEWORK_COOKIES } from '@solobrand/auth';
import { createApplication } from '@solobrand/core';
import type { HttpContext } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { ActionFile, actionFileOf, BINARY_TYPES, checkCookie, cookieNameProblem, detectBinaryType, MAX_COOKIE_SECONDS, serializeActionCookie } from './binary.js';
import type { ActionAuditEntry, ActionPrincipal, ActionSpec } from './contracts.js';
import { declarationProblems } from './declaration.js';
import { defineAction } from './define.js';
import { screenAction } from './http.js';
import { canonicalJson, redact } from './redact.js';
import { createActionRunner } from './runner.js';

const PDF = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = new TextEncoder().encode('<!doctype html><html><body>x</body></html>');

const user: ActionPrincipal = { kind: 'user', id: 1, scopes: '*', via: { kind: 'app' } };
const guest: ActionPrincipal = { kind: 'guest', id: null, scopes: '*', via: { kind: 'app' } };

const base = { label: { es: 'Agregar', en: 'Add' }, who: { user: true }, risk: 'review', undone_by: 'cart.remove_item', kind: 'change', approval: 'none' } as const;

function binarySpec(extra: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    label: { es: 'Subir el PDF', en: 'Upload the PDF' },
    input: { file: 'binary', kind: 'string|max:20' },
    who: { permission: 'legal.manage' },
    risk: 'review',
    undone_by: 'legal.remove_pdf',
    surfaces: ['ui'],
    route: 'PUT /api/legal/documents/:kind/pdf',
    binary: { types: ['application/pdf'], max_bytes: 1024 },
    ...extra,
  };
}

const keys = (problems: readonly { key: string }[]): string[] => problems.map((p) => p.key);

describe('cookie names (P26-22-P6, SB·6 1)', () => {
  it('every framework cookie is refused, with or without its __Host- prefix, in any case', () => {
    expect(FRAMEWORK_COOKIES.length).toBeGreaterThanOrEqual(5);
    for (const name of FRAMEWORK_COOKIES) {
      expect(cookieNameProblem(name), name).not.toBeNull();
      const bare = name.replace(/^__Host-/, '');
      expect(cookieNameProblem(bare), bare).toBe('actions.spec.cookie_framework');
      expect(cookieNameProblem(bare.toUpperCase()), bare.toUpperCase()).toBe('actions.spec.cookie_framework');
    }
  });

  it('__Host- and __Secure- names are the sessions’, never an action’s', () => {
    expect(cookieNameProblem('__Host-sb_cart')).toBe('actions.spec.cookie_prefixed');
    expect(cookieNameProblem('__secure-x')).toBe('actions.spec.cookie_prefixed');
  });

  it('only RFC 6265 tokens of up to 64 characters', () => {
    for (const bad of ['', 'a b', 'a;b', 'a,b', 'a=b', 'a"b', 'a\tb', 'ñ', 'x'.repeat(65), 'a(b)', 'a/b']) expect(cookieNameProblem(bad), JSON.stringify(bad)).toBe('actions.spec.cookie_name');
    expect(cookieNameProblem(7)).toBe('actions.spec.cookie_name');
    expect(cookieNameProblem('sb_cart')).toBeNull();
  });

  it('declarationProblems reports them, and a list of 1 to 4 without repeats', () => {
    const spec = (cookies: unknown): unknown => ({ ...base, label: base.label, cookies });
    expect(keys(declarationProblems('cart.add_item', spec(['sb_cart'])))).toEqual([]);
    expect(keys(declarationProblems('cart.add_item', spec(['sb_session'])))).toContain('actions.spec.cookie_framework');
    expect(keys(declarationProblems('cart.add_item', spec(['__Host-sb_cart'])))).toContain('actions.spec.cookie_prefixed');
    expect(keys(declarationProblems('cart.add_item', spec([])))).toContain('actions.spec.cookies');
    expect(keys(declarationProblems('cart.add_item', spec(['a', 'a'])))).toContain('actions.spec.cookies');
    expect(keys(declarationProblems('cart.add_item', spec(['a', 'b', 'c', 'd', 'e'])))).toContain('actions.spec.cookies');
  });
});

describe('cookie values (SB·6 2)', () => {
  it('a value with ; , space, CR, LF, quotes or past 256 characters throws; maxAge tops at 30 days', () => {
    for (const bad of ['a;b', 'a,b', 'a b', 'a\rb', 'a\nb', 'a"b', 'a\\b', 'x'.repeat(257), 'ñ']) {
      expect(() => checkCookie(['sb_cart'], 'cart.add_item', 'sb_cart', bad), JSON.stringify(bad)).toThrow(/cookie-octet/);
    }
    expect(() => checkCookie(['sb_cart'], 'cart.add_item', 'sb_cart', 'ok', { maxAge: MAX_COOKIE_SECONDS + 1 })).toThrow(/maxAge/);
    expect(() => checkCookie(['sb_cart'], 'cart.add_item', 'sb_cart', 'ok', { maxAge: -1 })).toThrow(/maxAge/);
    expect(() => checkCookie(['sb_cart'], 'cart.add_item', 'sb_other', 'ok')).toThrow(/does not declare/);
    expect(serializeActionCookie(checkCookie(['sb_cart'], 'cart.add_item', 'sb_cart', 'Ab-9_x', { maxAge: 60 }))).toBe('sb_cart=Ab-9_x; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=60');
  });
});

describe('binary declarations (SB·6 6, 7)', () => {
  it('a well-formed one passes', () => {
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec()))).toEqual([]);
  });

  it('markup and executables are never accepted: only the types storage proves by their bytes', () => {
    for (const type of ['image/svg+xml', 'text/html', 'application/xml', 'text/xml', 'application/javascript', 'application/x-msdownload', 'application/octet-stream', 'text/plain']) {
      expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ binary: { types: [type], max_bytes: 10 } }))), type).toContain('actions.spec.binary_type');
    }
    expect(BINARY_TYPES.some((t) => /svg|html|xml|script/.test(t))).toBe(false);
  });

  it('only the screen, a POST or PUT, one binary field, a cap of up to 16 MiB, no body_limit', () => {
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ surfaces: ['ui', 'mcp'] })))).toContain('actions.spec.binary_ui');
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ surfaces: undefined })))).toContain('actions.spec.binary_ui');
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ route: 'GET /api/x' })))).toContain('actions.spec.binary_route');
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ input: { a: 'binary', b: 'binary' } })))).toContain('actions.spec.binary_field');
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ input: { kind: 'string' } })))).toContain('actions.spec.binary_field');
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ binary: { types: ['application/pdf'], max_bytes: 16 * 1024 * 1024 + 1 } })))).toContain('actions.spec.binary_max');
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ body_limit: 10 })))).toContain('actions.spec.binary_body_limit');
    expect(keys(declarationProblems('legal.upload_pdf', { ...binarySpec(), binary: undefined }))).toContain('actions.spec.binary_missing');
  });

  it('never public: nobody opens an anonymous upload (SB·6)', () => {
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ who: { public: true } })))).toContain('actions.spec.binary_public');
  });

  it('its other fields go in the query string, which logs keep: none may be secret', () => {
    expect(keys(declarationProblems('legal.upload_pdf', binarySpec({ input: { file: 'binary', token: 'string|secret' } })))).toContain('actions.spec.binary_secret');
  });
});

describe('ActionFile', () => {
  it('its type is what the bytes prove, never markup', async () => {
    expect(detectBinaryType(PDF)).toBe('application/pdf');
    expect(detectBinaryType(PNG)).toBe('image/png');
    expect(detectBinaryType(SVG)).toBeNull();
    expect(detectBinaryType(HTML)).toBeNull();
    const file = await actionFileOf(PDF);
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(file.size).toBe(PDF.byteLength);
    expect(new Uint8Array(file.arrayBuffer())).toEqual(PDF);
    const window = new ActionFile(new Uint8Array(PNG.buffer, 2, 4), null, '0');
    expect(window.arrayBuffer().byteLength).toBe(4);
  });

  it('what is kept of it is its type, size and sha256: never its bytes', async () => {
    const file = await actionFileOf(PDF);
    const kept = JSON.stringify(redact({ file, kind: 'privacy' }, new Set()));
    expect(kept).not.toContain('PDF');
    expect(JSON.parse(kept)).toEqual({ file: { type: 'application/pdf', size: PDF.byteLength, sha256: file.sha256 }, kind: 'privacy' });
    expect(canonicalJson({ file })).toBe(canonicalJson({ file: file.summary() }));
  });
});

function runnerWith(spec: ActionSpec, handle: Parameters<typeof defineAction>[2]['handle'], audit?: ActionAuditEntry[]) {
  const action = defineAction(spec.route?.startsWith('PUT') ? 'legal.upload_pdf' : 'cart.add_item', spec, { handle });
  return createActionRunner({ actions: [action], ...(audit ? { audit: { record: async (e: ActionAuditEntry) => void audit.push(e) } } : {}) });
}

describe('the runner', () => {
  it('a binary field must be an ActionFile of a declared type: JSON never makes one (SB·6 6)', async () => {
    const seen: unknown[] = [];
    const runner = runnerWith(binarySpec({ who: { user: true } }) as unknown as ActionSpec, (_call, input) => {
      seen.push(input['file']);
      return { ok: true };
    });
    const opts = { principal: user, surface: 'ui' as const, context: {}, locale: 'en' as const };
    expect(await runner.run('legal.upload_pdf', { file: 'JVBERi0x', kind: 'privacy' }, opts)).toMatchObject({ ok: false, status: 422, error: { code: 'invalid_input', fields: { file: [expect.any(String)] } } });
    expect(await runner.run('legal.upload_pdf', { file: { bytes: [1, 2], type: 'application/pdf' }, kind: 'privacy' }, opts)).toMatchObject({ ok: false, status: 422 });
    expect(await runner.run('legal.upload_pdf', { file: await actionFileOf(PNG), kind: 'privacy' }, opts)).toMatchObject({ ok: false, status: 422, error: { fields: { file: [expect.stringContaining('application/pdf')] } } });
    expect(await runner.run('legal.upload_pdf', { file: await actionFileOf(SVG), kind: 'privacy' }, opts)).toMatchObject({ ok: false, status: 422 });
    expect(await runner.run('legal.upload_pdf', { file: await actionFileOf(new Uint8Array(0)), kind: 'privacy' }, opts)).toMatchObject({ ok: false, status: 422 });
    expect(seen).toEqual([]);
    expect(await runner.run('legal.upload_pdf', { file: await actionFileOf(PDF), kind: 'privacy' }, opts)).toMatchObject({ ok: true });
    expect(seen[0]).toBeInstanceOf(ActionFile);
    expect((seen[0] as ActionFile).type).toBe('application/pdf');
  });

  it('the audit keeps the file as type, size and sha256', async () => {
    const audit: ActionAuditEntry[] = [];
    const runner = runnerWith(binarySpec({ who: { user: true } }) as unknown as ActionSpec, () => ({ ok: true }), audit);
    const file = await actionFileOf(PDF);
    await runner.run('legal.upload_pdf', { file, kind: 'privacy' }, { principal: user, surface: 'ui', context: {} });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.input).toEqual({ file: { type: 'application/pdf', size: PDF.byteLength, sha256: file.sha256 }, kind: 'privacy' });
    expect(JSON.stringify(audit[0])).not.toContain('%PDF');
  });

  it('a cookie lands only on the screen, never in the result, the audit or the idempotency store (SB·6 4)', async () => {
    const audit: ActionAuditEntry[] = [];
    const stored: unknown[] = [];
    const spec = { ...base, who: { public: true }, cookies: ['sb_cart'] } as unknown as ActionSpec;
    const action = defineAction('cart.add_item', spec, {
      handle(call) {
        call.cookie('sb_cart', 'opaque-cart-id-0123456789abcdef', { maxAge: 3600 });
        return { items: 1 };
      },
    });
    const runner = createActionRunner({
      actions: [action],
      audit: { record: async (e: ActionAuditEntry) => void audit.push(e) },
      idempotency: {
        get: async () => null,
        put: async (...args: unknown[]) => void stored.push(args),
      } as never,
    });
    const jar: unknown[] = [];
    const onScreen = await runner.run('cart.add_item', {}, { principal: guest, surface: 'ui', context: {}, cookies: (c) => jar.push(c) });
    expect(onScreen).toEqual({ ok: true, status: 200, data: { items: 1 } });
    expect(jar).toEqual([{ name: 'sb_cart', value: 'opaque-cart-id-0123456789abcdef', maxAge: 3600 }]);
    // Another surface: the same code runs, the cookie goes nowhere (even if a sink were passed).
    const elsewhere: unknown[] = [];
    expect(await runner.run('cart.add_item', {}, { principal: { kind: 'user', id: 1, scopes: ['cart'], via: { kind: 'app' } }, surface: 'mcp', context: {}, cookies: (c) => elsewhere.push(c), idempotency_key: 'key-00000001' })).toMatchObject({ ok: true });
    expect(elsewhere).toEqual([]);
    expect(JSON.stringify(audit)).not.toContain('opaque-cart-id');
    expect(JSON.stringify(stored)).not.toContain('opaque-cart-id');
  });

  it('an undeclared cookie or a bad value fails the call', async () => {
    const action = defineAction('cart.add_item', { ...base, who: { public: true }, cookies: ['sb_cart'] } as unknown as ActionSpec, {
      handle(call) {
        call.cookie('sb_cart', 'a;b');
        return null;
      },
    });
    const runner = createActionRunner({ actions: [action] });
    const jar: unknown[] = [];
    expect(await runner.run('cart.add_item', {}, { principal: guest, surface: 'ui', context: {}, cookies: (c) => jar.push(c) })).toMatchObject({ ok: false, status: 500 });
    expect(jar).toEqual([]);
  });
});

function screenContext(body: BodyInit | null, headers: Record<string, string> = {}, query = '?kind=privacy'): HttpContext {
  const app = createApplication({ env: {} });
  const url = new URL(`https://app.example.test/api/legal/documents/privacy/pdf${query}`);
  return {
    request: new Request(url, { method: 'PUT', body, headers, ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) } as RequestInit),
    url,
    method: 'PUT',
    params: {},
    query: url.searchParams,
    app,
    container: app.container,
    execution: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    user: { id: 1, email: 'a@example.test', emailVerifiedAt: null, via: 'session', scopes: '*' },
    locals: new Map(),
    body: async () => {
      throw new Error('a binary action never parses the body as JSON');
    },
    ip: null,
  };
}

describe('screenAction with a file (SB·6 5)', () => {
  const seen: ActionFile[] = [];
  const action = defineAction('legal.upload_pdf', binarySpec({ who: { user: true } }) as unknown as ActionSpec, {
    handle(_call, input) {
      seen.push(input['file'] as ActionFile);
      return { kind: input['kind'] };
    },
  });
  const route = screenAction(action, () => ({}));

  it('reads the body as the file and the other fields from the query', async () => {
    const res = await route(screenContext(PDF));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { kind: 'privacy' } });
    expect(seen.at(-1)?.type).toBe('application/pdf');
    expect(seen.at(-1)?.size).toBe(PDF.byteLength);
  });

  it('a Content-Length past the cap is 413 without reading a byte', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(512));
      },
    });
    const res = await route(screenContext(stream, { 'Content-Length': '999999' }));
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThanOrEqual(1); // a stream may pre-pull once when built; nothing is read for the action
  });

  it('a body that lies (or has no length) is cut as soon as it passes the cap: never read whole', async () => {
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 400;
        if (sent > 100_000) throw new Error('read far past the cap');
        controller.enqueue(new Uint8Array(400).fill(0x25));
      },
    });
    const res = await route(screenContext(stream));
    expect(res.status).toBe(413);
    expect(sent).toBeLessThan(2_000);
  });

  it('a type the bytes do not prove is refused, whatever the client says', async () => {
    const res = await route(screenContext(SVG, { 'Content-Type': 'application/pdf' }));
    expect(res.status).toBe(422);
    const png = await route(screenContext(PNG, { 'Content-Type': 'application/pdf' }));
    expect(png.status).toBe(422);
  });

  it('nobody signed in: 401 before a byte of the body is read (SB·6)', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(256).fill(0x25));
      },
    });
    const ctx = { ...screenContext(stream), user: null };
    const before = seen.length;
    const res = await route(ctx);
    expect(res.status).toBe(401);
    expect(pulled).toBeLessThanOrEqual(1);
    expect(seen.length).toBe(before);
  });

  it('a query key named like the file never stands in for it', async () => {
    const res = await route(screenContext(null, {}, '?kind=privacy&file=%25PDF-1.7'));
    expect(res.status).toBe(422);
  });
});

describe('screenAction with a cookie', () => {
  it('a success sets it HttpOnly, Secure, SameSite=Lax; a refusal sets nothing', async () => {
    const action = defineAction('cart.add_item', { ...base, who: { public: true }, cookies: ['sb_cart'], input: { qty: 'integer|min:1' } } as unknown as ActionSpec, {
      handle(call) {
        call.cookie('sb_cart', 'c4f1e2d3a4b5c6d7e8f9a0b1c2d3e4f5');
        return { ok: true };
      },
    });
    const route = screenAction(action, () => ({}), () => guest);
    const ctx = (qty: unknown): HttpContext => ({ ...screenContext(null), method: 'POST', body: async () => ({ qty }) });
    const ok = await route(ctx(1));
    expect(ok.headers.get('Set-Cookie')).toBe('sb_cart=c4f1e2d3a4b5c6d7e8f9a0b1c2d3e4f5; Path=/; HttpOnly; Secure; SameSite=Lax');
    const refused = await route(ctx(0));
    expect(refused.status).toBe(422);
    expect(refused.headers.get('Set-Cookie')).toBeNull();
  });
});
