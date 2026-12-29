/**
 * actions@1 — door A (M10, CONTRACT-CHANGES.md A5): SoloBrand's MCP, its orb and its flows list and
 * run the app's actions through ONE signed endpoint, with the same runner as every other surface
 * (surface, permission, two-step confirmation, credits with a cap, idempotency, audit).
 *
 *   import { solobrandActions, actorAmongOwners } from '@solobrand/actions';
 *   const door = solobrandActions({ actions, actor: actorAmongOwners(team.listOwners) });
 *   const oa = ownerAccess(team, { capabilities: (ctx) => ({ actions: door.capability(ctx) }) });
 *   router.get('/.well-known/solobrand.json', (ctx) => oa.manifest(ctx));
 *   router.post(door.endpoint, (ctx) => door.handle(ctx));
 *
 * Signed exactly like owner-access@1 (`X-SoloBrand-Signature: t=…,v1=HMAC-SHA256(key, "t.body")`,
 * `t` ±300 s, a one-use `id`), with its OWN key, `SOLOBRAND_ACTIONS_KEY`: a key equal to any other
 * `SOLOBRAND_*KEY` of the app (owner-access, the events key that signs what the app sends) counts as
 * no key.
 *
 * It lives here and not in `@solobrand/platform` (as A5 first said) because it runs the runner:
 * `@solobrand/actions` already depends on `@solobrand/platform`, and the reverse would be a cycle.
 *
 * Nothing here logs: not the body, not the key, not the signature, not the input.
 */
import { dbTokens } from '@solobrand/db';
import type { Application } from '@solobrand/core';
import type { HttpContext, Principal } from '@solobrand/http';
import { claimSignedCall, markSolobrandCall, SIGNATURE_HEADER, verifyEventSignature } from '@solobrand/platform';
import type { OwnerAccessOwner } from '@solobrand/platform/owner-access';
import type { ActionApproval, ActionDeclaration, ActionErrorCode, ActionLocale, ActionPrincipal, ActionResult, RegisteredAction, RunOptions } from './contracts.js';
import { ACTION_ID } from './declaration.js';
import { requestRunnerOptions, type ScreenRunnerOptions } from './http.js';
import { actionsMessages } from './messages.js';
import { canonicalJson, redact, secretFieldsOf, sha256Hex } from './redact.js';
import { ACTION_STATUS, createActionRunner, principalKey } from './runner.js';

export const ACTIONS_DOOR_VERSION = 1;
export const ACTIONS_DOOR_ENDPOINT = '/api/solobrand/actions';
export const ACTIONS_DOOR_KEY_ENV = 'SOLOBRAND_ACTIONS_KEY';
/** A shorter key is guessable: the capability then reports itself as not configured. */
export const ACTIONS_DOOR_KEY_MIN = 32;
/** The body is read up to this many bytes and no further. */
export const ACTIONS_DOOR_MAX_BODY = 65_536;
/** Every call's `id`, for as long as its signature could still be accepted (the owner-access ledger, its own table). */
export const ACTIONS_DOOR_CALLS_TABLE = 'sb_actions_calls';

const CALL_ID = /^[0-9A-Za-z_-]{10,64}$/;
/** Every other key SoloBrand gives the app (`SOLOBRAND_EVENTS_KEY`, `SOLOBRAND_OWNER_ACCESS_KEY`…). */
const OTHER_KEY = /^SOLOBRAND_[A-Z0-9_]*KEY$/;
const ROLE = /^[a-z][a-z0-9_.-]{0,31}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;

/** The person of SoloBrand's workspace on whose behalf SoloBrand signs (what it vouches for). */
export interface SolobrandActor {
  /** As SoloBrand sends it, lowercased. */
  readonly email: string;
  /** Their role in the workspace (`owner`, `admin`…): kept in the audit; the app may use it. */
  readonly role: string;
}

/** The app's own user the actor is: an ACTIVE owner or administrator of the app. */
export interface SolobrandActorUser {
  readonly id: number;
  readonly email: string;
  readonly emailVerifiedAt?: string | null;
}

export interface SolobrandActionsOptions {
  /** The app's actions (`app/actions.generated.ts` and its plugins'). Only those with `solobrand` in `surfaces` are reachable. */
  readonly actions: readonly RegisteredAction<HttpContext>[];
  /**
   * Who the actor is in the app: its active owner or administrator with that e-mail, or null (the
   * call is then `forbidden`). Never anyone else: door A runs with an owner's policy, never more.
   */
  actor(ctx: HttpContext, actor: SolobrandActor): Promise<SolobrandActorUser | null>;
  /** The runner's stores and checks (default: the app's D1, its gate, its events — `requestRunnerOptions`). */
  runnerOptions?(ctx: HttpContext): ScreenRunnerOptions;
  /** Default `/api/solobrand/actions`. */
  readonly endpoint?: string;
  /**
   * Other signed operations of the app, by name (`mcp.settings.get` …: `mcpSettingsOperations()` of
   * `@solobrand/mcp/runtime`). The door signs, dedupes, resolves the actor to an active owner (anyone
   * else: `forbidden`), audits and answers `{ v, id, result }`; the operation only does its job.
   * Names are `a.b` or `a.b.c` in snake_case and never `actions.*` (the door's own).
   */
  readonly operations?: Readonly<Record<string, SolobrandOperation>>;
}

/** What a signed operation receives: the call, already verified, and the owner it runs as. */
export interface SolobrandOperationCall {
  /** The signed call's `id` (one use). */
  readonly id: string;
  /** The signed body without `v`, `id`, `op`, `actor` and `locale`: the operation validates it. */
  readonly input: Readonly<Record<string, unknown>>;
  readonly actor: SolobrandActor;
  /** The app's active owner the actor is. */
  readonly user: SolobrandActorUser;
  readonly principal: ActionPrincipal;
  readonly locale: ActionLocale;
  /** The request as that owner (its policy; `body()` empty). */
  readonly context: HttpContext;
  /** The runner's stores and checks for this request (audit, credits, clock…). */
  readonly runner: ScreenRunnerOptions;
  /** Every action the app declares (not only door A's): for a readiness report. */
  readonly declarations: readonly ActionDeclaration[];
}

/** An operation answers the A1 envelope; what it throws is `failed` and never leaves. */
export type SolobrandOperation = (call: SolobrandOperationCall) => Promise<ActionResult>;

const OPERATION_NAME = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){1,2}$/;

/** `capabilities.actions` of `/.well-known/solobrand.json`. Public: no secret. */
export interface SolobrandActionsCapability {
  readonly version: typeof ACTIONS_DOOR_VERSION;
  readonly endpoint: string;
  readonly configured: boolean;
  /** Every services.call inside `actions.run` carries `X-SoloBrand-Call` (P26-22-P4b): SoloBrand charges it to the call's key. */
  readonly call_header: true;
}

/** One action of the catalog `actions.list` answers: its declaration, nothing of its code. */
// `status`, `middleware`, `body_limit`, `cookies`, `binary` and `public_credits` are how the app's own screen answers, and `approval` leaves only when its author wrote it: not part of actions@1 (catalogEntry leaves them out).
export type SolobrandCatalogEntry = Omit<ActionDeclaration, 'status' | 'middleware' | 'body_limit' | 'cookies' | 'binary' | 'public_credits' | 'approval'> & {
  /** As its author declared it. Absent: nobody did, and a person approves it. */
  readonly approval?: ActionApproval;
};

type EnvHolder = { readonly app: Pick<Application, 'env'> };

export interface SolobrandActionsDoor {
  readonly endpoint: string;
  /** Whether the app holds a usable key of its own. */
  configured(ctx: EnvHolder): boolean;
  capability(ctx: EnvHolder): SolobrandActionsCapability;
  /** `POST <endpoint>`: one signed operation per call, `actions.list` or `actions.run`. */
  handle(ctx: HttpContext): Promise<Response>;
}

type Body = Readonly<Record<string, unknown>>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** The door's own refusals (nothing ran): `{ error: { code, errors? } }`, the shape of owner-access@1. */
function refuse(status: number, code: string, errors?: Readonly<Record<string, string>>): Response {
  return json({ error: { code, ...(errors !== undefined ? { errors } : {}) } }, status);
}

function keyOf(env: Readonly<Record<string, unknown>>): string | null {
  const key = env[ACTIONS_DOOR_KEY_ENV];
  if (typeof key !== 'string' || key.length < ACTIONS_DOOR_KEY_MIN) return null;
  // Its own key, never another SoloBrand key of the app: the owner-access one (one leaked key must
  // not open both doors) nor SOLOBRAND_EVENTS_KEY, which signs the app's OUTGOING events in this
  // same format (SB·6b): a body the app itself signed would otherwise pass here.
  for (const [name, value] of Object.entries(env)) {
    if (name !== ACTIONS_DOOR_KEY_ENV && OTHER_KEY.test(name) && value === key) return null;
  }
  return key;
}

/** The body, read up to `max` bytes and no further; null past it. */
async function readCapped(request: Request, max: number): Promise<Uint8Array | null> {
  const declared = request.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > max) return null;
  if (request.body === null) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** The catalog's view of a declaration (actions.list, and the app's MCP `tools/list`): plain data, no code. */
export function catalogEntry(d: ActionDeclaration): SolobrandCatalogEntry {
  return {
    id: d.id,
    label: d.label,
    description: d.description,
    kind: d.kind,
    record: d.record,
    input: d.input,
    output: d.output,
    who: d.who,
    risk: d.risk,
    autonomy: d.autonomy,
    undone_by: d.undone_by,
    credits: d.credits,
    services: d.services,
    surfaces: d.surfaces,
    route: d.route,
    events: d.events,
    money: d.money,
    plugin: d.plugin,
    ...(d.approval !== null ? { approval: d.approval } : {}),
  };
}

/** The actor of a call, or the field error. */
function actorOf(value: unknown): SolobrandActor | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return 'invalid';
  const { email, role } = value as Record<string, unknown>;
  if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email)) return 'email_invalid';
  if (typeof role !== 'string' || !ROLE.test(role)) return 'role_invalid';
  return { email: email.toLowerCase(), role };
}

/**
 * `actor` from the app's owners (owner-access@1 `listOwners`): the ACTIVE owner with that e-mail.
 * An app whose administrators are not owners composes its own.
 */
export function actorAmongOwners<C>(listOwners: (ctx: C) => Promise<readonly OwnerAccessOwner[]>): (ctx: C, actor: SolobrandActor) => Promise<SolobrandActorUser | null> {
  return async (ctx, actor) => {
    const owner = (await listOwners(ctx)).find((o) => o.active && o.email.toLowerCase() === actor.email.toLowerCase());
    return owner === undefined ? null : { id: owner.id, email: owner.email };
  };
}

/**
 * The request as the resolved user (an owner's policy, as from a session: `can`, the generated
 * policies and the owner filter see them). Never the signed body: `body()` is empty.
 */
function asUser(ctx: HttpContext, user: SolobrandActorUser): HttpContext {
  const principal: Principal = { id: user.id, email: user.email, emailVerifiedAt: user.emailVerifiedAt ?? null, via: 'session', scopes: '*' };
  const empty = Object.freeze({});
  return {
    request: ctx.request,
    url: ctx.url,
    method: ctx.method,
    params: ctx.params,
    query: ctx.query,
    app: ctx.app,
    container: ctx.container,
    execution: ctx.execution,
    user: principal,
    locals: new Map(),
    body: async () => empty,
    ip: ctx.ip,
  };
}

/**
 * What leaves through door A ends in a model (SoloBrand's orb, its MCP), and there a `secret` output
 * is never shown (SB·6): its value is tachado here. When SoloBrand can reveal one once to the person,
 * that opens with an explicit mark; until then, never.
 */
function outward(result: ActionResult, decl: ActionDeclaration | undefined): ActionResult {
  if (result.data === undefined) return result;
  // The declared secret fields and any secret-looking key (password, token…), at any depth.
  return { ...result, data: redact(result.data, decl === undefined ? new Set() : secretFieldsOf(decl)) };
}

export function solobrandActions(options: SolobrandActionsOptions): SolobrandActionsDoor {
  const endpoint = options.endpoint ?? ACTIONS_DOOR_ENDPOINT;
  const runnerOptionsOf = options.runnerOptions ?? requestRunnerOptions;
  const reachable = options.actions.filter((a) => a.declaration.surfaces.includes('solobrand'));
  const declared = new Map(options.actions.map((a) => [a.declaration.id, a.declaration]));
  const operations: Readonly<Record<string, SolobrandOperation>> = options.operations ?? {};
  for (const name of Object.keys(operations)) {
    if (!OPERATION_NAME.test(name) || name.startsWith('actions.')) throw new Error(`@solobrand/actions: "${name}" is not a signed operation name (a.b or a.b.c, never actions.*)`);
    if (typeof operations[name] !== 'function') throw new Error(`@solobrand/actions: operation "${name}" is not a function`);
  }

  /** An envelope the runner never saw (an actor who is not the app's), in the call's locale. */
  function envelope(runner: ScreenRunnerOptions, locale: ActionLocale, code: ActionErrorCode): ActionResult {
    const key = `actions.error.${code}`;
    const message = runner.translate ? runner.translate(locale, key) : (actionsMessages[locale][key] ?? code);
    return { ok: false, status: ACTION_STATUS[code], error: { code, message } };
  }

  /** The app's user the actor is, or null. A callback answering someone else is a bug: refused, reported. */
  async function resolve(ctx: HttpContext, runner: ScreenRunnerOptions, actor: SolobrandActor): Promise<SolobrandActorUser | null> {
    // Read as unknown: a callback written in plain JS may answer anything.
    const user: unknown = await options.actor(ctx, actor);
    if (user === null || user === undefined) return null;
    const u = (typeof user === 'object' ? user : {}) as Partial<Record<keyof SolobrandActorUser, unknown>>;
    if (typeof u.id !== 'number' || !Number.isSafeInteger(u.id) || u.id < 1 || typeof u.email !== 'string' || u.email.toLowerCase() !== actor.email) {
      runner.onError?.(new Error('@solobrand/actions: actor() answered a user that is not the actor'), 'solobrand.actor');
      return null;
    }
    return { id: u.id, email: u.email, emailVerifiedAt: typeof u.emailVerifiedAt === 'string' ? u.emailVerifiedAt : null };
  }

  function principalFor(user: SolobrandActorUser, actor: SolobrandActor, call: string): ActionPrincipal {
    return { kind: 'user', id: user.id, scopes: '*', via: { kind: 'solobrand', actor: { email: actor.email, role: actor.role }, call } };
  }

  /** The catalog answer, with the SHA-256 of its canonical JSON (SoloBrand re-reads only when it changes). */
  async function catalog(id: string, actions: readonly SolobrandCatalogEntry[]): Promise<Response> {
    return json({ v: ACTIONS_DOOR_VERSION, id, hash: await sha256Hex(canonicalJson(actions)), actions });
  }

  async function list(ctx: HttpContext, id: string, body: Body, locale: ActionLocale): Promise<Response> {
    const actor = body['actor'] === undefined ? null : actorOf(body['actor']);
    if (typeof actor === 'string') return refuse(422, 'actions.invalid', { actor });

    const runnerOptions = runnerOptionsOf(ctx);
    if (actor === null) {
      // The catalog itself (SoloBrand reads it after each deploy): what is reachable from here and on.
      const actions: SolobrandCatalogEntry[] = [];
      // The runner's gate 1, the same rule: without anyone to say a plugin is on, its actions do not exist (SB·6b).
      for (const a of reachable) {
        const on = runnerOptions.active ? await runnerOptions.active(a.declaration, ctx) : a.declaration.plugin === null;
        if (on) actions.push(catalogEntry(a.declaration));
      }
      return catalog(id, actions);
    }
    // What THIS person may run through SoloBrand (what the orb and the MCP show them).
    const user = await resolve(ctx, runnerOptions, actor);
    if (user === null) return json({ v: ACTIONS_DOOR_VERSION, id, result: envelope(runnerOptions, locale, 'forbidden') });
    const as = asUser(ctx, user);
    const runner = createActionRunner<HttpContext>({ ...runnerOptions, actions: reachable });
    const available = await runner.available({ principal: principalFor(user, actor, id), surface: 'solobrand', context: as });
    return catalog(id, available.map(catalogEntry));
  }

  /** One audit row for something the runner did not run itself; a failing audit never fails the call. */
  async function audit(ctx: HttpContext, runner: ScreenRunnerOptions, row: { action: string; principal: string; via: ActionPrincipal['via']; input: unknown; output: unknown; result: ActionResult }): Promise<void> {
    if (!runner.audit) return;
    try {
      await runner.audit.record({
        action: row.action,
        principal: row.principal,
        surface: 'solobrand',
        via: row.via,
        input: row.input,
        output: row.output,
        status: row.result.status,
        code: row.result.ok ? 'ok' : (row.result.error?.code ?? 'failed'),
        previous: null,
        at: runner.now ? runner.now() : ctx.app.clock.now(),
      });
    } catch (error) {
      runner.onError?.(error, row.action);
    }
  }

  async function operate(ctx: HttpContext, id: string, body: Body, locale: ActionLocale, name: string, operation: SolobrandOperation): Promise<Response> {
    const actor = actorOf(body['actor']);
    if (typeof actor === 'string') return refuse(422, 'actions.invalid', { actor });
    const input: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body)) if (!['v', 'id', 'op', 'actor', 'locale'].includes(k)) Object.defineProperty(input, k, { value: v, enumerable: true });
    Object.freeze(input);
    const via = { kind: 'solobrand', actor, call: id } as const;
    const runnerOptions = runnerOptionsOf(ctx);
    const user = await resolve(ctx, runnerOptions, actor);
    if (user === null) {
      const result = envelope(runnerOptions, locale, 'forbidden');
      await audit(ctx, runnerOptions, { action: name, principal: principalKey({ kind: 'guest', id: null, scopes: '*', via }), via, input: redact(input, new Set()), output: null, result });
      return json({ v: ACTIONS_DOOR_VERSION, id, result });
    }
    const principal = principalFor(user, actor, id);
    let result: ActionResult;
    try {
      const answer: unknown = await operation({ id, input, actor, user, principal, locale, context: asUser(ctx, user), runner: runnerOptions, declarations: [...declared.values()] });
      const a = answer as Partial<ActionResult> | null;
      if (a === null || typeof a !== 'object' || typeof a.ok !== 'boolean' || typeof a.status !== 'number') throw new Error(`@solobrand/actions: operation "${name}" answered outside the envelope`);
      result = a as ActionResult;
    } catch (error) {
      runnerOptions.onError?.(error, name);
      result = envelope(runnerOptions, locale, 'failed');
    }
    // Secret-looking keys never leave (what leaves ends in a model).
    const out: ActionResult = result.data === undefined ? result : { ...result, data: redact(result.data, new Set()) };
    await audit(ctx, runnerOptions, { action: name, principal: principalKey(principal), via, input: redact(input, new Set()), output: out.data ?? null, result: out });
    return json({ v: ACTIONS_DOOR_VERSION, id, result: out });
  }

  async function run(ctx: HttpContext, id: string, body: Body, locale: ActionLocale): Promise<Response> {
    const errors: Record<string, string> = {};
    const action = body['action'];
    if (typeof action !== 'string' || !ACTION_ID.test(action)) errors['action'] = 'invalid';
    const input = body['input'] ?? {};
    if (typeof input !== 'object' || input === null || Array.isArray(input)) errors['input'] = 'not_an_object';
    const actor = actorOf(body['actor']);
    if (typeof actor === 'string') errors['actor'] = actor;
    for (const flag of ['preview', 'confirm'] as const) if (body[flag] !== undefined && typeof body[flag] !== 'boolean') errors[flag] = 'invalid';
    for (const text of ['confirmation_id', 'idempotency_key'] as const) {
      const v = body[text];
      if (v !== undefined && (typeof v !== 'string' || v === '' || v.length > 128)) errors[text] = 'invalid';
    }
    if (Object.keys(errors).length > 0 || typeof action !== 'string' || typeof actor === 'string') return refuse(422, 'actions.invalid', errors);

    const runnerOptions = runnerOptionsOf(ctx);
    const user = await resolve(ctx, runnerOptions, actor);
    if (user === null) {
      // Someone SoloBrand vouches for who is not this app's: nothing runs, and the app keeps that it was asked.
      const result = envelope(runnerOptions, locale, 'forbidden');
      const decl = declared.get(action);
      const via = { kind: 'solobrand', actor, call: id } as const;
      await audit(ctx, runnerOptions, { action, principal: principalKey({ kind: 'guest', id: null, scopes: '*', via }), via, input: redact(input, decl ? secretFieldsOf(decl) : new Set()), output: null, result });
      return json({ v: ACTIONS_DOOR_VERSION, id, result });
    }

    const as = asUser(ctx, user);
    const runner = createActionRunner<HttpContext>({ ...runnerOptions, actions: reachable });
    const cid = body['confirmation_id'];
    const key = body['idempotency_key'];
    const flags: Partial<Pick<RunOptions<HttpContext>, 'preview' | 'confirm' | 'confirmation_id' | 'idempotency_key'>> = {
      ...(body['preview'] === true ? { preview: true } : {}),
      ...(body['confirm'] === true ? { confirm: true } : {}),
      ...(typeof cid === 'string' ? { confirmation_id: cid } : {}),
      ...(typeof key === 'string' ? { idempotency_key: key } : {}),
    };
    // What the action spends on SoloBrand's services is this signed call's (X-SoloBrand-Call), preview included.
    markSolobrandCall(as.container, id);
    const result = await runner.run(action, input, { principal: principalFor(user, actor, id), surface: 'solobrand', context: as, locale, ...flags });
    return json({ v: ACTIONS_DOOR_VERSION, id, result: outward(result, declared.get(action)) });
  }

  return {
    endpoint,
    configured: (ctx) => keyOf(ctx.app.env) !== null,
    capability: (ctx) => ({ version: ACTIONS_DOOR_VERSION, endpoint, configured: keyOf(ctx.app.env) !== null, call_header: true }),

    async handle(ctx) {
      const key = keyOf(ctx.app.env);
      if (key === null) return refuse(503, 'actions.not_configured');
      const bytes = await readCapped(ctx.request, ACTIONS_DOOR_MAX_BODY);
      if (bytes === null) return refuse(413, 'actions.too_large');
      let raw: string;
      try {
        raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      } catch {
        // Not what SoloBrand signs (UTF-8 JSON): it cannot carry a valid signature.
        return refuse(401, 'actions.bad_signature');
      }
      // Verified on the exact bytes, in constant time, before anything reads them.
      const now = Math.floor(ctx.app.clock.now().getTime() / 1000);
      if (!(await verifyEventSignature(key, ctx.request.headers.get(SIGNATURE_HEADER), raw, { now }))) return refuse(401, 'actions.bad_signature');

      let body: Body;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return refuse(422, 'actions.invalid', { body: 'not_an_object' });
        body = parsed as Body;
      } catch {
        return refuse(422, 'actions.invalid', { body: 'not_json' });
      }
      if (body['v'] !== ACTIONS_DOOR_VERSION) return refuse(409, 'actions.version');
      const id = body['id'];
      if (typeof id !== 'string' || !CALL_ID.test(id)) return refuse(422, 'actions.invalid', { id: 'invalid' });
      // Each id runs once: a replay inside the signature's window is refused before any op runs.
      if (!(await claimSignedCall(ctx.container.make(dbTokens.database), ACTIONS_DOOR_CALLS_TABLE, id, now))) return refuse(409, 'actions.replayed');

      const locale = body['locale'];
      if (locale !== undefined && locale !== 'es' && locale !== 'en') return refuse(422, 'actions.invalid', { locale: 'invalid' });
      const lang: ActionLocale = locale ?? 'es';
      switch (body['op']) {
        case 'actions.list':
          return list(ctx, id, body, lang);
        case 'actions.run':
          return run(ctx, id, body, lang);
        default: {
          const name = body['op'];
          const operation = typeof name === 'string' && Object.prototype.hasOwnProperty.call(operations, name) ? operations[name] : undefined;
          if (typeof name !== 'string' || operation === undefined) return refuse(404, 'actions.unknown_op');
          return operate(ctx, id, body, lang, name, operation);
        }
      }
    },
  };
}
