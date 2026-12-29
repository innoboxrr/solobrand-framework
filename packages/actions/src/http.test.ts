import { createApplication } from '@solobrand/core';
import { createKernel, FormRequest, type HttpContext, type Middleware } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import type { ActionPrincipal } from './contracts.js';
import { actionActiveToken, actionResponse, adaptedAction, buyerOrSession, requestRunnerOptions, deriveContext, formRequestAction, localeOfRequest, principalOf, responseData, screenAction } from './http.js';
import { defineAction } from './define.js';
import { createActionRunner } from './runner.js';

function context(user: HttpContext['user'] = { id: 1, email: 'a@example.test', emailVerifiedAt: null, via: 'session', scopes: '*' }): HttpContext {
  const app = createApplication({ env: {} });
  const url = new URL('https://app.example.test/mcp?secret=leak');
  return {
    request: new Request(url, { method: 'POST', body: '{"caller":"body"}' }),
    url,
    method: 'POST',
    params: {},
    query: url.searchParams,
    app,
    container: app.container,
    execution: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    user,
    locals: new Map(),
    body: async () => ({ caller: 'body' }),
    ip: null,
  };
}

const me: ActionPrincipal = { kind: 'user', id: 1, scopes: '*', via: { kind: 'solobrand', actor: { email: 'o@example.test', role: 'owner' } } };

describe('principalOf', () => {
  it('a session is everything the person can, a token only its scopes, and a token claiming * nothing', () => {
    expect(principalOf(context())).toMatchObject({ kind: 'user', id: 1, scopes: '*' });
    expect(principalOf(context({ id: 2, email: 'b@example.test', emailVerifiedAt: null, via: 'token', scopes: ['a:read'] }))).toMatchObject({ scopes: ['a:read'] });
    expect(principalOf(context({ id: 2, email: 'b@example.test', emailVerifiedAt: null, via: 'token', scopes: '*' }))).toMatchObject({ scopes: [] });
    expect(principalOf(context(null))).toMatchObject({ kind: 'guest', id: null });
  });
});

describe('deriveContext', () => {
  it("never carries the caller's body or query; its own params, query and body", async () => {
    const d = deriveContext(context(), { method: 'GET', params: { id: '3' }, query: { page: 2, q: 'x', skip: null } });
    expect(d.params).toEqual({ id: '3' });
    expect([...d.query.entries()]).toEqual([['page', '2'], ['q', 'x']]);
    expect(await d.body()).toEqual({});
    expect(d.method).toBe('GET');
  });
});

describe('formRequestAction', () => {
  class ShowNote extends FormRequest {
    override authorize(ctx: HttpContext): boolean {
      return ctx.params['id'] === '1'; // a policy that answers false instead of throwing
    }
    override handle(ctx: HttpContext): unknown {
      return { id: Number(ctx.params['id']) };
    }
  }

  it('a row the policy refuses with false is a 404, exactly like a missing one (SB·6)', async () => {
    const action = formRequestAction('notes.show_note', { label: { es: 'Ver', en: 'View' }, kind: 'read', record: 'Note', who: { owner: true }, risk: 'safe', undone_by: 'nothing' }, ShowNote, { method: 'GET', record: true });
    const runner = createActionRunner<HttpContext>({ actions: [action] });
    const ok = await runner.run('notes.show_note', { id: 1 }, { principal: me, surface: 'solobrand', context: context() });
    expect(ok).toEqual({ ok: true, status: 200, data: { id: 1 } });
    const refused = await runner.run('notes.show_note', { id: 2 }, { principal: me, surface: 'solobrand', context: context(), locale: 'en' });
    expect(refused).toEqual({ ok: false, status: 404, error: { code: 'not_found', message: 'Not found.' } });
  });
});

describe('responses', () => {
  it('unwraps the envelope (a page keeps its meta), and 204 is null', async () => {
    expect(await responseData(Response.json({ data: { a: 1 } }))).toEqual({ a: 1 });
    expect(await responseData(Response.json({ data: [1], meta: { page: 1 } }))).toEqual({ items: [1], meta: { page: 1 } });
    expect(await responseData(new Response(null, { status: 204 }))).toBeNull();
    await expect(responseData(new Response('<html>', { headers: { 'Content-Type': 'text/html' } }))).rejects.toThrow();
  });

  it('an action result as the app envelope', async () => {
    const ok = actionResponse({ ok: true, status: 200, data: { a: 1 } });
    expect(await ok.json()).toEqual({ data: { a: 1 } });
    const bad = actionResponse({ ok: false, status: 422, error: { code: 'invalid_input', message: 'x', fields: { a: ['y'] } } });
    expect(bad.status).toBe(422);
    expect(await bad.json()).toEqual({ data: null, message: 'x', code: 'invalid_input', errors: { a: ['y'] } });
  });

  it('the locale comes from Accept-Language, es by default', () => {
    expect(localeOfRequest(new Request('https://x.test', { headers: { 'Accept-Language': 'en-US,es;q=0.5' } }))).toBe('en');
    expect(localeOfRequest(new Request('https://x.test', { headers: { 'Accept-Language': 'fr' } }))).toBe('es');
  });
});

describe('adaptedAction (M7: the lock at run time, by identity)', () => {
  class StoreNote extends FormRequest {
    override authorize(): boolean {
      return true;
    }
    override handle(): unknown {
      return {};
    }
  }
  const spec = { label: { es: 'Crear', en: 'Create' }, who: { user: true }, risk: 'safe', undone_by: 'notes.create_note' } as const;

  it('a FormRequest or a screen handler belongs to its action only while that action is registered', () => {
    const store = formRequestAction('notes.create_note', spec, StoreNote, { method: 'POST' });
    const pin = defineAction<HttpContext>('notes.pin_note', { ...spec, undone_by: 'notes.pin_note' }, { handle: () => ({}) });
    const route = screenAction(pin);
    expect(adaptedAction(StoreNote, [store, pin])).toBe('notes.create_note');
    expect(adaptedAction(route, [store, pin])).toBe('notes.pin_note');
    expect(route.action).toBe('notes.pin_note');
    // Not registered in this app: no.
    expect(adaptedAction(route, [store])).toBeNull();
    // Another class with the same name, or a handler that only claims the mark: no.
    const Same = class StoreNote extends FormRequest {
      override handle(): unknown {
        return {};
      }
    };
    expect(adaptedAction(Same, [store, pin])).toBeNull();
    const fake = Object.assign(async () => new Response(), { action: 'notes.pin_note' });
    expect(adaptedAction(fake, [store, pin])).toBeNull();
    expect(adaptedAction(null, [store])).toBeNull();
  });
});

describe('screenAction: the path names what runs (0.2.2)', () => {
  it('a path param is input over the body, and a success answers the declared status', async () => {
    const seen: Record<string, unknown>[] = [];
    const add = defineAction<HttpContext>(
      'catalog.add_variant_note',
      { label: { es: 'Nota', en: 'Note' }, input: { variant: 'integer', note: 'string|max:20' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible', status: 201 },
      { handle: (_call, input) => (seen.push({ ...input }), { ok: true }) },
    );
    const route = screenAction(add, () => ({}));
    const ctx = { ...context(), params: { variant: '7' }, body: async () => ({ variant: 8, note: 'hola' }) };
    const res = await route(ctx);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ data: { ok: true } });
    // The body said 8; the route said 7: what the route names is what runs.
    expect(seen).toEqual([{ variant: 7, note: 'hola' }]);
  });
});

describe('requestRunnerOptions and plugins (SB·6b)', () => {
  it("takes the plugin gate from the container when @solobrand/plugins bound it; without it there is none (fail closed)", async () => {
    const { createDatabase } = await import('@solobrand/db');
    const { dbTokens } = await import('@solobrand/db');
    const { createContainer } = await import('@solobrand/core');
    const c = { ...context(), container: createContainer() } as HttpContext;
    c.container.instance(dbTokens.database, createDatabase({} as D1Database));
    expect(requestRunnerOptions(c).active).toBeUndefined();
    const gate = async () => false;
    c.container.instance(actionActiveToken, gate);
    expect(requestRunnerOptions(c).active).toBe(gate);
  });

  it("translates with the app's texts (a plugin's 409 keeps its sentence), and what the app does not know with the runner's (0.2.3)", async () => {
    const { createDatabase, dbTokens } = await import('@solobrand/db');
    const { AppError } = await import('@solobrand/core');
    const app = createApplication({ env: {}, messages: { es: { 'orders.errors.bad_transition': 'El pedido no puede pasar a ese estado.' }, en: { 'orders.errors.bad_transition': 'The order cannot move to that state.' } } });
    const c = { ...context(), app, container: app } as unknown as HttpContext;
    c.container.instance(dbTokens.database, createDatabase({} as D1Database));
    const options = requestRunnerOptions(c);
    expect(options.translate?.('es', 'orders.errors.bad_transition')).toBe('El pedido no puede pasar a ese estado.');
    const move = defineAction<HttpContext>(
      'orders.move_order',
      { label: { es: 'Mover', en: 'Move' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible' },
      { handle: () => { throw new AppError('conflict', 'orders.errors.bad_transition'); } },
    );
    const runner = createActionRunner<HttpContext>({ actions: [move], translate: options.translate });
    const session: ActionPrincipal = { kind: 'user', id: 1, scopes: '*', via: { kind: 'app' } };
    const res = await runner.run('orders.move_order', {}, { principal: session, surface: 'ui', context: c, locale: 'en' });
    expect(res.error?.message).toBe('The order cannot move to that state.');
    // A key the app does not have (the runner's own): its own text, never the bare key.
    const missing = await runner.run('orders.nope_nope', {}, { principal: session, surface: 'ui', context: c, locale: 'es' });
    expect(missing.error?.message).not.toBe('actions.error.unknown_action');
    expect(missing.error?.message.length).toBeGreaterThan(0);
  });
});

describe('0.2.3: 204, camelCase, middleware', () => {
  it('a declared 204 answers no body; camelCase fields are fields', async () => {
    const del = defineAction<HttpContext>(
      'catalog.delete_variant',
      { label: { es: 'Borrar', en: 'Delete' }, input: { variantId: 'integer' }, who: { user: true }, risk: 'confirm', undone_by: 'irreversible', status: 204 },
      { handle: () => null },
    );
    const res = await screenAction(del, () => ({}))({ ...context(), params: { variantId: '3' } });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });
});

describe('buyerOrSession (0.2.5: buyer actions of app.json)', () => {
  it('the request\'s buyer first, even with a team session; without one, the session', async () => {
    const withBuyer = buyerOrSession(async () => ({ id: 7 }));
    expect(await withBuyer(context())).toEqual({ kind: 'buyer', id: 7, scopes: '*', via: { kind: 'app' } });
    const none = buyerOrSession(async () => null);
    expect((await none(context())).kind).toBe('user');
    expect((await none(context(null))).kind).toBe('guest');
  });
});


describe('a key on the route of a FormRequest action', () => {
  const route = (approval?: 'none') => {
    class SaveNote extends FormRequest {
      override authorize(): boolean {
        return true;
      }
      override handle(): Response {
        return Response.json({ data: { saved: true } });
      }
    }
    formRequestAction('notes.update_note', { label: { es: 'x', en: 'x' }, who: { user: true, scope: 'notes:write' }, risk: 'review', undone_by: 'notes.update_note', ...(approval ? { approval } : {}) }, SaveNote, { method: 'PUT' });
    return async (via: 'token' | 'session'): Promise<number> => {
      const app = createApplication({ env: {} });
      const signed: Middleware = (ctx, next) => {
        ctx.user = { id: 2, email: 'b@example.test', emailVerifiedAt: null, via, scopes: via === 'token' ? ['notes:write'] : '*' };
        return next();
      };
      const kernel = createKernel({ app, middleware: { signed }, routes: (r) => void r.put('/notes', SaveNote).middleware('signed') });
      const execution = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
      return (await kernel.fetch(new Request('https://app.example.test/notes', { method: 'PUT', body: '{}', headers: { 'Content-Type': 'application/json' } }), {}, execution)).status;
    };
  };

  it('is refused when the action waits for a person; a session is not, nor what its author released', async () => {
    expect(await route()('token')).toBe(403);
    expect(await route()('session')).toBe(200);
    expect(await route('none')('token')).toBe(200);
  });
});
