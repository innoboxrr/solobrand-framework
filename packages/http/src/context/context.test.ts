import { describe, expect, it } from 'vitest';
import { createContext } from './context.js';
import { fakeApp } from '../kernel/fakes.test.js';

const app = fakeApp();
const post = (body: BodyInit | null, type?: string, headers: Record<string, string> = {}): Request =>
  new Request('https://app.test/x?q=1', { method: 'POST', body, headers: { ...(type ? { 'content-type': type } : {}), ...headers } });

describe('createContext', () => {
  it('exposes url, method, query, params, locals and a fresh scope', () => {
    const ctx = createContext({ request: new Request('https://app.test/a?b=2'), app, params: { id: '1' } });
    expect(ctx.method).toBe('GET');
    expect(ctx.url.pathname).toBe('/a');
    expect(ctx.query.get('b')).toBe('2');
    expect(ctx.params).toEqual({ id: '1' });
    expect(ctx.user).toBeNull();
    expect(ctx.container).not.toBe(app);
    ctx.locals.set('k', 1);
    expect(ctx.locals.get('k')).toBe(1);
    expect(() => ctx.execution.waitUntil(Promise.resolve())).not.toThrow();
  });

  it('takes the IP from CF-Connecting-IP only, never X-Forwarded-For', () => {
    const spoofed = new Request('https://app.test/', { headers: { 'x-forwarded-for': '6.6.6.6', 'x-real-ip': '6.6.6.6' } });
    expect(createContext({ request: spoofed, app }).ip).toBeNull();
    const cf = new Request('https://app.test/', { headers: { 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '6.6.6.6' } });
    expect(createContext({ request: cf, app }).ip).toBe('203.0.113.9');
  });

  it('parses JSON once and caches it', async () => {
    const ctx = createContext({ request: post('{"a":1}', 'application/json; charset=utf-8'), app });
    const first = await ctx.body();
    expect(first).toEqual({ a: 1 });
    expect(await ctx.body()).toBe(first);
  });

  it('parses urlencoded forms with repeated and [] keys', async () => {
    const ctx = createContext({ request: post('a=1&b=2&b=3&c[]=x', 'application/x-www-form-urlencoded'), app });
    expect(await ctx.body()).toEqual({ a: '1', b: ['2', '3'], c: ['x'] });
  });

  it('parses multipart forms', async () => {
    const fd = new FormData();
    fd.append('name', 'Ana');
    fd.append('file', new Blob(['hi']), 'hi.txt');
    const ctx = createContext({ request: new Request('https://app.test/', { method: 'POST', body: fd }), app });
    const body = await ctx.body();
    expect(body.name).toBe('Ana');
    expect(body.file).toBeInstanceOf(Blob);
  });

  it('a __proto__ form key is data, never a prototype', async () => {
    const ctx = createContext({ request: post('__proto__=x&constructor=y', 'application/x-www-form-urlencoded'), app });
    const body = await ctx.body();
    expect(Object.getPrototypeOf(body)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(body, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });

  it('a JSON __proto__ key does not pollute', async () => {
    const ctx = createContext({ request: post('{"__proto__":{"polluted":true}}', 'application/json'), app });
    await ctx.body();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('empty body and GET are an empty object', async () => {
    expect(await createContext({ request: post(null), app }).body()).toEqual({});
    expect(await createContext({ request: new Request('https://app.test/'), app }).body()).toEqual({});
  });

  it('rejects invalid JSON, non-object JSON and unknown media types', async () => {
    await expect(createContext({ request: post('{nope', 'application/json'), app }).body()).rejects.toMatchObject({ code: 'validation_failed', messageKey: 'errors.invalid_json' });
    await expect(createContext({ request: post('[1,2]', 'application/json'), app }).body()).rejects.toMatchObject({ messageKey: 'errors.invalid_json' });
    await expect(createContext({ request: post('"str"', 'application/json'), app }).body()).rejects.toMatchObject({ messageKey: 'errors.invalid_json' });
    await expect(createContext({ request: post('<x/>', 'text/xml'), app }).body()).rejects.toMatchObject({ messageKey: 'errors.unsupported_media_type' });
  });

  it('caps the body by Content-Length before reading', async () => {
    const ctx = createContext({ request: post('{"a":1}', 'application/json', { 'content-length': '999999' }), app, maxBody: 10 });
    await expect(ctx.body()).rejects.toMatchObject({ code: 'payload_too_large', status: 413 });
  });

  it('caps a streamed body without Content-Length while reading', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(64));
        if (pulled > 1000) controller.close();
      },
    });
    const request = new Request('https://app.test/', { method: 'POST', body: stream, headers: { 'content-type': 'application/json' }, duplex: 'half' } as RequestInit);
    await expect(createContext({ request, app, maxBody: 100 }).body()).rejects.toMatchObject({ code: 'payload_too_large' });
    expect(pulled).toBeLessThan(10);
  });

  it('accepts a body exactly at the cap', async () => {
    const body = JSON.stringify({ a: 'x'.repeat(10) });
    expect(await createContext({ request: post(body, 'application/json'), app, maxBody: body.length }).body()).toEqual({ a: 'x'.repeat(10) });
    await expect(createContext({ request: post(body, 'application/json'), app, maxBody: body.length - 1 }).body()).rejects.toMatchObject({ code: 'payload_too_large' });
  });

  it('refuses a method outside the contract', () => {
    expect(() => createContext({ request: new Request('https://app.test/', { method: 'PROPFIND' }), app })).toThrow(/method_unsupported/);
  });
});
