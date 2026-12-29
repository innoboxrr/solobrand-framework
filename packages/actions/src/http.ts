/**
 * The HTTP side of actions (M5): who is calling, from a request, and an action that runs a
 * FormRequest — the generated CRUD — through **the same `runFormRequest`** the screen route runs.
 * Same authorize (the generated policy, someone else's row → 404), same rules (with the app's DB
 * lookup), same huecos, same answer; the runner adds its gates (surface, key scope, confirmation,
 * idempotency, credits, audit) for the surfaces that are not the screen.
 *
 * The screen keeps calling its route as before: the FormRequest is its adapter.
 */
import { authTokens } from '@solobrand/auth';
import { AppError, applicationIn, token, type Token } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { guardFormRequest, readLimited, runFormRequest, type FormRequestClass, type HttpContext, type Method } from '@solobrand/http';
import { ActionFile, actionFileOf, serializeActionCookie, type QueuedCookie } from './binary.js';
import { mayNeedApproval } from './approval.js';
import { binaryFieldsOf } from './declaration.js';
import { actionsMessages } from './messages.js';
import { platformExecutionToken, platformToken } from '@solobrand/platform';
import type { ActionCall, ActionDeclaration, ActionHandler, ActionInput, ActionLocale, ActionPrincipal, ActionResult, ActionRunnerOptions, ActionSpec, ActionVia, RegisteredAction } from './contracts.js';
import { d1CreditGate } from './credits.js';
import { d1PublicCreditGate, PUBLIC_CREDITS_REACHED } from './public-credits.js';
import { d1ActionStores } from './d1.js';
import { defineAction } from './define.js';
import { createActionRunner } from './runner.js';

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
          // A row the policy refuses is a 404 like a missing one, whether the policy throws not_found
          // (the generated one does) or answers false (SB·6: never depend on how a policy says no).
          load: async (call: ActionCall<HttpContext>, recordId: string | number): Promise<Authorized | null> => {
            const ctx = contextFor(call, String(recordId));
            return (await new Request().authorize(ctx)) === true ? { id: String(recordId), ctx, allowed: true } : null;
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
  const registered = defineAction<HttpContext, Authorized>(id, spec, handler, options.plugin !== undefined ? { plugin: options.plugin } : {});
  adapters.set(Request, registered);
  // Its own route takes a key too (`policy.scopes`), with nobody there to approve: what waits for a person
  // is asked for at the app's MCP, as with `screenAction`.
  const { declaration } = registered;
  if (declaration.who.public !== true && mayNeedApproval(declaration)) {
    guardFormRequest(Request, (ctx) => {
      if (ctx.user?.via === 'token') throw new AppError('forbidden');
    });
  }
  return registered;
}

/** Which registered action each adapter (a FormRequest class, a screenAction handler) belongs to. */
const adapters = new WeakMap<object, RegisteredAction<HttpContext>>();

/**
 * The id of the action a route handler adapts, when that action is one of `actions` (by identity,
 * never by name: a class or handler with the same name from elsewhere is not it), or null (M7).
 */
export function adaptedAction(handler: unknown, actions: readonly RegisteredAction<HttpContext>[]): string | null {
  if ((typeof handler !== 'function' && typeof handler !== 'object') || handler === null) return null;
  const registered = adapters.get(handler);
  return registered !== undefined && actions.includes(registered) ? registered.declaration.id : null;
}

// ── The screen route of a declared action (M6) ──────────────────────────

/** The request's locale (Accept-Language), es or en; Spanish by default. */
export function localeOfRequest(request: Request): ActionLocale {
  for (const part of (request.headers.get('accept-language') ?? '').split(',')) {
    const primary = part.split(';')[0]?.trim().split('-')[0]?.toLowerCase();
    if (primary === 'es' || primary === 'en') return primary;
  }
  return 'es';
}

/**
 * Whether the request's user holds a team permission: a manager (`team.manage`) holds every one;
 * anyone else holds the ones the gate grants under that same name (the template's host `team` 1.1).
 */
export async function gateCan(_principal: ActionPrincipal, permission: string, ctx: HttpContext): Promise<boolean> {
  if (ctx.user === null) return false;
  const gate = ctx.container.make(authTokens.gate);
  return (await gate.allows(ctx.user, 'team.manage')) || (await gate.allows(ctx.user, permission));
}

/** An action's answer as the app's HTTP envelope: `{ data }`, or `{ data: null, message, code, errors? }`. */
export function actionResponse(result: ActionResult): Response {
  // 204 has no body (a DELETE that answered 204 before it was an action still does).
  if (result.ok && result.status === 204) return new Response(null, { status: 204 });
  if (result.ok) return Response.json({ data: result.data ?? null }, { status: result.status });
  const error = result.error;
  return Response.json(
    { data: null, message: error?.message ?? '', code: error?.code ?? 'failed', ...(error?.fields ? { errors: error.fields } : {}) },
    { status: result.status, headers: { 'Cache-Control': 'no-store' } },
  );
}

/** What a screen route of an action runs with besides the action itself (the stores, the permission check). */
export type ScreenRunnerOptions = Omit<ActionRunnerOptions<HttpContext>, 'actions'>;

/** Emits an action's CRM event through the platform client, in the request's waitUntil; never throws. */
export async function emitActionEvent(call: ActionCall<HttpContext>, event: string, data: unknown): Promise<void> {
  const ctx = call.context;
  if (!ctx.container.has(platformToken)) {
    ctx.app.logger.warn('platform client not bound; event dropped', { type: event });
    return;
  }
  if (!ctx.container.has(platformExecutionToken)) ctx.container.instance(platformExecutionToken, ctx.execution);
  const payload = typeof data === 'object' && data !== null && !Array.isArray(data) ? (data as Readonly<Record<string, unknown>>) : { value: data };
  await ctx.container.make(platformToken).events.emit({ type: event, data: payload });
}

/**
 * Whether a plugin's action may run: its plugin is on. `@solobrand/plugins`' provider binds it
 * (this package does not import plugins: no cycle). Unbound, a plugin's action does not exist.
 */
export const actionActiveToken: Token<(declaration: ActionDeclaration, ctx: HttpContext) => Promise<boolean>> = token('actions.active');

/** The runner options of a request: the app's D1 stores, the gate's permissions, events and the app clock. */
export function requestRunnerOptions(ctx: HttpContext): ScreenRunnerOptions {
  const active = ctx.container.has(actionActiveToken) ? ctx.container.make(actionActiveToken) : null;
  const db = ctx.container.make(dbTokens.database);
  const now = (): Date => ctx.app.clock.now();
  return {
    ...d1ActionStores(db, { now }),
    credits: d1CreditGate(db, { now }),
    publicCredits: d1PublicCreditGate(db, {
      now,
      onError: (error, action) => ctx.app.logger.error('public credits failed', { action, error: String(error) }),
      reached: (event) => {
        ctx.app.logger.warn(PUBLIC_CREDITS_REACHED, { ...event });
        // The visitor does not wait for whoever tells the owner; and who tells them does it outside this
        // request, whose SoloBrand client is sealed (it sends no mail).
        ctx.execution.waitUntil(applicationIn(ctx.app, ctx.app.scope()).events.emit(PUBLIC_CREDITS_REACHED, event));
      },
    }),
    can: gateCan,
    emit: emitActionEvent,
    ...(active !== null ? { active } : {}),
    onError: (error, action) => ctx.app.logger.error('action failed', { action, error: String(error) }),
    // The app's texts (its own and its plugins'): a 409's «El pedido no puede pasar a ese estado.», not its key.
    translate: (locale, key, params) => ctx.app.i18n.withLocale(locale).t(key, params),
    now,
  };
}

/**
 * Who calls a buyer action's screen route: the request's buyer (their own session, `currentBuyer` of
 * @solobrand/buyers) first — even with a team session open in the same browser — else the session.
 */
export function buyerOrSession(find: (ctx: HttpContext) => Promise<{ readonly id: number } | null>): (ctx: HttpContext) => Promise<ActionPrincipal> {
  return async (ctx) => {
    const buyer = await find(ctx);
    return buyer !== null ? { kind: 'buyer', id: buyer.id, scopes: '*', via: { kind: 'app' } } : principalOf(ctx);
  };
}

/** A route handler marked with the action it adapts (CONTRACT-CHANGES A3: `Router.routes()` reads it). */
export type ActionRouteHandler = ((ctx: HttpContext) => Promise<Response>) & { readonly action: string };

/**
 * A binary action's body as an ActionFile, or `too_large`: a Content-Length past the cap is refused
 * without reading a byte, and the stream is cut as soon as it passes it (never read whole and measured
 * after). An empty body gives an empty file, which the runner refuses.
 */
async function readActionFile(ctx: HttpContext, max: number): Promise<ActionFile | 'too_large'> {
  const declared = ctx.request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared.trim()) || Number(declared.trim()) > max)) {
    void ctx.request.body?.cancel().catch(() => undefined);
    return 'too_large';
  }
  try {
    return await actionFileOf(await readLimited(ctx.request.body, max));
  } catch (error) {
    if (error instanceof AppError && error.code === 'payload_too_large') return 'too_large';
    throw error;
  }
}

function tooLargeResponse(locale: ActionLocale, field: string, max: number): Response {
  const message = (actionsMessages[locale]['actions.error.binary_too_large'] ?? '').replace('{max}', String(max));
  return actionResponse({ ok: false, status: 413, error: { code: 'invalid_input', message, fields: { [field]: [message] } } });
}

/**
 * The screen route of a declared action: the person's session calls it through the runner with
 * surface `ui` (a key is refused there: it uses the app's MCP). The route's `:id` is the record;
 * the query (GET) or the body is the input.
 */
export function screenAction(
  action: RegisteredAction<HttpContext>,
  options: (ctx: HttpContext) => ScreenRunnerOptions = requestRunnerOptions,
  // Who calls: the request's team session or a guest (`principalOf`); a plugin's buyer route passes
  // its buyer (M9). It never widens a session: it is only asked who this request is.
  principal: (ctx: HttpContext) => ActionPrincipal | Promise<ActionPrincipal> = principalOf,
): ActionRouteHandler {
  const id = action.declaration.id;
  const binary = action.declaration.binary;
  const [fileField] = binaryFieldsOf(action.declaration.input);
  const handler = async (ctx: HttpContext): Promise<Response> => {
    const runner = createActionRunner<HttpContext>({ ...options(ctx), actions: [action] });
    const input: Record<string, unknown> = {};
    // A binary action (P26-22-P6): the body is the file, read with its cap enforced while reading;
    // its other fields come in the query string. Anything else: JSON (or the query for GET/DELETE).
    let file: ActionFile | null = null;
    const who = await principal(ctx);
    if (binary !== null && fileField !== undefined) {
      // Nobody signed in: the runner answers 401 before a byte of the body is read (SB·6).
      if (who.kind === 'guest') {
        void ctx.request.body?.cancel().catch(() => undefined);
        return actionResponse(await runner.run(id, {}, { principal: who, surface: 'ui', context: ctx, locale: localeOfRequest(ctx.request) }));
      }
      const read = await readActionFile(ctx, binary.max_bytes);
      if (read === 'too_large') return tooLargeResponse(localeOfRequest(ctx.request), fileField, binary.max_bytes);
      file = read;
    }
    const source: Iterable<[string, unknown]> = binary !== null || ctx.method === 'GET' || ctx.method === 'DELETE' ? ctx.query.entries() : Object.entries(await ctx.body());
    // The path's params win over the body's or the query's keys of the same name: what the route
    // names is what runs (a body cannot point `/variants/7` at variant 8). `:id` is the record.
    const params = Object.entries(ctx.params);
    const fromPath = new Set(params.map(([k]) => k));
    for (const [k, v] of source) {
      // A binary action's file comes only from the body: no query key stands in for it.
      if (k !== 'id' && !fromPath.has(k) && k !== fileField) Object.defineProperty(input, k, { value: v, enumerable: true });
    }
    for (const [k, v] of params) Object.defineProperty(input, k, { value: v, enumerable: true });
    if (fileField !== undefined && file !== null && !fromPath.has(fileField)) Object.defineProperty(input, fileField, { value: file, enumerable: true });
    const cookies: QueuedCookie[] = [];
    const result = await runner.run(id, input, {
      principal: who,
      surface: 'ui',
      context: ctx,
      locale: localeOfRequest(ctx.request),
      cookies: (cookie) => {
        cookies.push(cookie);
      },
    });
    const response = actionResponse(result);
    // Only a success sets what the code asked for: a refused call changes no cookie.
    if (result.ok) for (const cookie of cookies) response.headers.append('Set-Cookie', serializeActionCookie(cookie));
    return response;
  };
  const marked = Object.defineProperty(handler, 'action', { value: id, enumerable: true }) as ActionRouteHandler;
  adapters.set(marked, action);
  return marked;
}
