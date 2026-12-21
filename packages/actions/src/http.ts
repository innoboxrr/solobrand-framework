/**
 * The HTTP side of actions (M5): who is calling, from a request, and an action that runs a
 * FormRequest — the generated CRUD — through **the same `runFormRequest`** the screen route runs.
 * Same authorize (the generated policy, someone else's row → 404), same rules (with the app's DB
 * lookup), same huecos, same answer; the runner adds its gates (surface, key scope, confirmation,
 * idempotency, credits, audit) for the surfaces that are not the screen.
 *
 * The screen keeps calling its route as before: the FormRequest is its adapter.
 */
import { AppError } from '@solobrand/core';
import { runFormRequest, type FormRequestClass, type HttpContext, type Method } from '@solobrand/http';
import type { ActionCall, ActionHandler, ActionInput, ActionPrincipal, ActionVia, RegisteredAction } from './contracts.js';
import type { ActionSpec } from './contracts.js';
import { defineAction } from './define.js';

/** The runner's principal for a request: its user (session `'*'`, token its scopes), or a guest. */
export function principalOf(ctx: Pick<HttpContext, 'user'>, via: ActionVia = { kind: 'app' }): ActionPrincipal {
  const user = ctx.user;
  if (user === null) return { kind: 'guest', id: null, scopes: '*', via };
  return { kind: 'user', id: user.id, scopes: user.via === 'token' ? (user.scopes === '*' ? [] : user.scopes) : '*', via };
}

export interface DerivedRequest {
  readonly method: Method;
  readonly params?: Readonly<Record<string, string>>;
  /** Becomes the query string (GET) — `page`, `per_page`, `q`. */
  readonly query?: Readonly<Record<string, unknown>>;
  /** What `ctx.body()` answers. */
  readonly body?: ActionInput;
}

/**
 * A context for running a FormRequest as if its route had been called: the same app, container,
 * user and execution; its own params, query, body and request cache. Never the caller's body.
 */
export function deriveContext(ctx: HttpContext, request: DerivedRequest): HttpContext {
  const url = new URL(ctx.url.href);
  url.search = '';
  for (const [k, v] of Object.entries(request.query ?? {})) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') url.searchParams.set(k, String(v));
  }
  const body = Object.freeze({ ...(request.body ?? {}) });
  const derived: HttpContext = {
    request: ctx.request,
    url,
    method: request.method,
    params: Object.freeze({ ...(request.params ?? {}) }),
    query: url.searchParams,
    app: ctx.app,
    container: ctx.container,
    execution: ctx.execution,
    user: ctx.user,
    locals: new Map(),
    body: async () => body,
    ip: ctx.ip,
  };
  return derived;
}

/** What a FormRequest answered, as action data: the envelope's `data` (with `meta` for a page), null for 204. */
export async function responseData(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return null;
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('json')) throw new AppError('internal', 'errors.internal');
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('data' in body)) return body;
  const envelope = body as { data: unknown; meta?: unknown };
  return envelope.meta === undefined ? envelope.data : { items: envelope.data, meta: envelope.meta };
}

export interface FormRequestActionOptions {
  readonly method: Exclude<Method, 'HEAD' | 'OPTIONS'>;
  /** The route's `:id` row: the runner asks for `id` and the request loads and authorizes it. */
  readonly record?: boolean;
  /** Keys read from the query string (an index: `page`, `per_page`, `q`). */
  readonly query?: readonly string[];
  readonly plugin?: string;
}

/** The row an action works on, already authorized by the FormRequest (with the context that did it). */
interface Authorized {
  readonly id: string;
  readonly ctx: HttpContext;
  readonly allowed: boolean;
}

/**
 * An action whose code is a FormRequest (the generated CRUD). Its `who`, risk, undo and surfaces are
 * the declaration's; what the request does — authorize, rules, handle and its huecos — runs unchanged.
 */
export function formRequestAction(id: string, spec: ActionSpec, Request: FormRequestClass, options: FormRequestActionOptions): RegisteredAction<HttpContext> {
  const queryKeys = new Set(options.query ?? []);
  const split = (input: ActionInput): { query: Record<string, unknown>; body: Record<string, unknown> } => {
    const query: Record<string, unknown> = {};
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input)) Object.defineProperty(queryKeys.has(k) || options.method === 'GET' ? query : body, k, { value: v, enumerable: true });
    return { query, body };
  };
  const contextFor = (call: ActionCall<HttpContext>, recordId: string | null, input: ActionInput = {}): HttpContext => {
    const { query, body } = split(input);
    return deriveContext(call.context, { method: options.method, ...(recordId !== null ? { params: { id: recordId } } : {}), query, body });
  };

  const handler: ActionHandler<HttpContext, Authorized> = {
    // Authorizing before the confirmation step: someone else's row is a 404 now, not after a «yes».
    ...(options.record === true
      ? {
          load: async (call: ActionCall<HttpContext>, recordId: string | number): Promise<Authorized | null> => {
            const ctx = contextFor(call, String(recordId));
            return { id: String(recordId), ctx, allowed: (await new Request().authorize(ctx)) === true };
          },
        }
      : {}),
    authorize: async (call, record) => (record !== null ? record.allowed : (await new Request().authorize(contextFor(call, null))) === true),
    rules: () => null,
    handle: async (call, input, record) => {
      const ctx = contextFor(call, record?.id ?? null, input);
      return responseData(await runFormRequest(Request, ctx));
    },
  };
  return defineAction<HttpContext, Authorized>(id, spec, handler, options.plugin !== undefined ? { plugin: options.plugin } : {});
}
