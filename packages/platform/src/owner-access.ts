/**
 * owner-access@1 (docs/es/owner-access.md), the app's side, in ONE place (P24-167).
 *
 * Every app used to copy this handler by hand and the copies drifted (sb-app-1 lost the
 * `unknown_op` guard and the https check). The framework now owns what the contract fixes —
 * the key, the signature on the raw body, the body limit, `v`, `id`, the op dispatch, the error
 * codes and shapes, `owners.access_link` through `@solobrand/auth` — and the app gives only what
 * is its own: who its owners are, how it invites, lists and revokes, and how it audits.
 *
 *   import { ownerAccess } from '@solobrand/platform/owner-access';
 *   const oa = ownerAccess({ listOwners, createInvitation, listInvitations, revokeInvitation, auditAccessLink });
 *   router.get('/.well-known/solobrand.json', (ctx) => oa.manifest(ctx));
 *   router.post(OWNER_ACCESS_ENDPOINT, (ctx) => oa.handle(ctx));
 *
 * A subpath on purpose: it needs `@solobrand/auth` at runtime, the main entry does not.
 */
import { authTokens } from '@solobrand/auth';
import type { Application, Container } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import { SIGNATURE_HEADER, SIGNATURE_TOLERANCE_SECONDS, verifyEventSignature } from './signature.js';

export const OWNER_ACCESS_VERSION = 1;
export const OWNER_ACCESS_ENDPOINT = '/api/solobrand/owner-access';
export const OWNER_ACCESS_KEY_ENV = 'SOLOBRAND_OWNER_ACCESS_KEY';
/** A shorter key is guessable: the capability then reports itself as not configured. */
export const OWNER_ACCESS_KEY_MIN = 32;
export const OWNER_ACCESS_MAX_BODY = 8_192;
/**
 * Every call's `id`, for as long as its signature could still be accepted (P24-249): a signed call
 * replayed within the window would otherwise run again — and `owners.access_link` answers with a
 * fresh sign-in link. Created on first use (`CREATE TABLE IF NOT EXISTS`), no migration to list.
 */
export const OWNER_ACCESS_CALLS_TABLE = 'sb_owner_access_calls';
const CALLS_DDL = `CREATE TABLE IF NOT EXISTS ${OWNER_ACCESS_CALLS_TABLE} (id TEXT PRIMARY KEY NOT NULL, seen_at INTEGER NOT NULL)`;
/** A signature dated `t` passes from t - tolerance to t + tolerance: an id is kept twice that. */
const CALLS_KEEP_SECONDS = 2 * SIGNATURE_TOLERANCE_SECONDS;
const callsReady = new WeakSet<object>();

/** True the first time this `id` is seen within the window; false for a replay. */
async function firstCall(db: Database, id: string, now: number): Promise<boolean> {
  if (!callsReady.has(db)) {
    await db.execute(CALLS_DDL);
    callsReady.add(db);
  }
  await db.execute(`DELETE FROM ${OWNER_ACCESS_CALLS_TABLE} WHERE seen_at < ?`, [now - CALLS_KEEP_SECONDS]);
  const inserted = await db.execute(`INSERT INTO ${OWNER_ACCESS_CALLS_TABLE} (id, seen_at) VALUES (?, ?) ON CONFLICT(id) DO NOTHING`, [id, now]);
  return inserted.changes === 1;
}

/** What the handler reads of a request context (an `HttpContext` is one). */
export interface OwnerAccessContext {
  readonly request: Request;
  readonly app: Pick<Application, 'env' | 'clock'>;
  readonly container: Pick<Container, 'make'>;
}

/** One owner as `owners.list` answers it. */
export interface OwnerAccessOwner {
  readonly id: number;
  readonly email: string;
  readonly name: string | null;
  readonly active: boolean;
  /** The first owner (the app's site owner): gets unassigned records, cannot be demoted. */
  readonly titular: boolean;
  /** ISO 8601. */
  readonly since: string;
}

export interface OwnerAccessInvitation {
  readonly id: number;
  readonly email: string;
  readonly role: string;
  readonly expires_at: string;
}

export interface OwnerAccessPendingInvitation extends OwnerAccessInvitation {
  /** `'solobrand'` or the id of the user who invited from the app. */
  readonly by: 'solobrand' | number;
}

/** A refused input: `{ field: code }`, answered as `422 owner_access.invalid` with `errors`. */
export interface OwnerAccessInvalid {
  readonly invalid: Readonly<Record<string, string>>;
}

/** What the app gives: its team, its invitations, its audit. `call` is the request's `id` (audit it). */
export interface OwnerAccessTeam<C extends OwnerAccessContext = OwnerAccessContext> {
  /** Every owner, active or not (role owner only). The handler puts the titular first. */
  listOwners(ctx: C): Promise<readonly OwnerAccessOwner[]>;
  /**
   * Validates `email`, `name` (optional) and `role` (already defaulted to `'owner'`) with the app's
   * own rules, issues the invitation (replacing a pending one for that email), audits it with
   * `via: 'solobrand'` and `call`, and returns the link ONCE (only its hash is stored).
   */
  createInvitation(
    ctx: C,
    input: { readonly email: unknown; readonly name: unknown; readonly role: unknown },
    call: string,
  ): Promise<{ readonly invitation: OwnerAccessInvitation; readonly link: string } | OwnerAccessInvalid>;
  /** Pending invitations (the handler drops the expired ones), never their links. */
  listInvitations(ctx: C): Promise<readonly OwnerAccessPendingInvitation[]>;
  /** Revokes a pending invitation and audits it; false when it was not pending (not an error). */
  revokeInvitation(ctx: C, invitation: number, call: string): Promise<boolean>;
  /** Audits an `owners.access_link` (actor empty, the owner, the call) — NEVER with the link. */
  auditAccessLink(ctx: C, owner: OwnerAccessOwner, call: string, expiresAt: string): Promise<void>;
}

export interface OwnerAccessOptions {
  /** Where the operations live (the manifest's `endpoint`). Default `/api/solobrand/owner-access`. */
  readonly endpoint?: string;
}

export interface OwnerAccessHandlers<C extends OwnerAccessContext> {
  /** `GET /.well-known/solobrand.json`: public, no secrets. */
  manifest(ctx: C): Response;
  /** `POST <endpoint>`: one signed operation per call. */
  handle(ctx: C): Promise<Response>;
  /** Whether the app holds a usable key (the manifest's `configured`). */
  configured(ctx: C): boolean;
}

type Body = Readonly<Record<string, unknown>>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}

/** The contract's error shape `{ error: { code, errors? } }`, not the app's usual one. */
export function ownerAccessError(status: number, code: string, errors?: Readonly<Record<string, string>>): Response {
  return json({ error: { code, ...(errors !== undefined ? { errors } : {}) } }, status);
}

const fail = ownerAccessError;

function keyOf(ctx: OwnerAccessContext): string | null {
  const key = ctx.app.env[OWNER_ACCESS_KEY_ENV];
  return typeof key === 'string' && key.length >= OWNER_ACCESS_KEY_MIN ? key : null;
}

/** The origin links are built on (APP_URL), or null when it is not set: SoloBrand checks it without mailing. */
export function ownerAccessAppUrl(ctx: OwnerAccessContext): string | null {
  const configured = ctx.app.env['APP_URL'];
  if (typeof configured !== 'string' || configured === '') return null;
  try {
    return new URL(configured).origin;
  } catch {
    return null;
  }
}

function isInvalid(value: unknown): value is OwnerAccessInvalid {
  return typeof value === 'object' && value !== null && 'invalid' in value;
}

function titularFirst(owners: readonly OwnerAccessOwner[]): OwnerAccessOwner[] {
  return [...owners.filter((o) => o.titular), ...owners.filter((o) => !o.titular)];
}

export function ownerAccess<C extends OwnerAccessContext>(team: OwnerAccessTeam<C>, options: OwnerAccessOptions = {}): OwnerAccessHandlers<C> {
  const endpoint = options.endpoint ?? OWNER_ACCESS_ENDPOINT;

  async function ownersList(ctx: C, id: string): Promise<Response> {
    const owners = titularFirst(await team.listOwners(ctx));
    return json({ id, owners: owners.map((o) => ({ id: o.id, email: o.email, name: o.name, active: o.active, titular: o.titular, since: o.since })) });
  }

  // «Forgot password»'s one-use link for an ACTIVE owner, returned instead of mailed. Never 404 for
  // a bad owner (SoloBrand reads 404 as unknown_op); the link is never audited.
  async function ownersAccessLink(ctx: C, id: string, body: Body): Promise<Response> {
    const target = body['owner'];
    if (typeof target !== 'number' || !Number.isSafeInteger(target) || target < 1) return fail(422, 'owner_access.invalid', { owner: 'invalid' });
    const owner = (await team.listOwners(ctx)).find((o) => o.id === target);
    if (owner === undefined || !owner.active) return fail(422, 'owner_access.invalid', { owner: 'not_an_active_owner' });
    const accounts = ctx.container.make(authTokens.accounts);
    // A custom account service without it: the op does not exist in this app.
    if (accounts.issuePasswordResetLink === undefined) return fail(404, 'owner_access.unknown_op');
    const issued = await accounts.issuePasswordResetLink(owner.id, { origin: ctx.request.url });
    if (!issued.ok) {
      if (issued.error.messageKey === 'auth.app_url_missing') return fail(503, 'owner_access.no_app_url');
      return fail(422, 'owner_access.invalid', { owner: 'not_an_active_owner' });
    }
    const { link, expires_at } = issued.value;
    if (!link.startsWith('https://')) return fail(503, 'owner_access.no_app_url');
    await team.auditAccessLink(ctx, owner, id, expires_at);
    return json({ id, owner: { id: owner.id, email: owner.email, name: owner.name ?? null }, link, expires_at });
  }

  async function invitationsCreate(ctx: C, id: string, body: Body): Promise<Response> {
    const result = await team.createInvitation(ctx, { email: body['email'], name: body['name'], role: body['role'] ?? 'owner' }, id);
    if (isInvalid(result)) return fail(422, 'owner_access.invalid', result.invalid);
    const { invitation, link } = result;
    return json({ id, invitation: { id: invitation.id, email: invitation.email, role: invitation.role, expires_at: invitation.expires_at }, link }, 201);
  }

  async function invitationsList(ctx: C, id: string): Promise<Response> {
    const now = ctx.app.clock.now().getTime();
    const rows = (await team.listInvitations(ctx)).filter((r) => Date.parse(r.expires_at) > now);
    return json({ id, invitations: rows.map((r) => ({ id: r.id, email: r.email, role: r.role, expires_at: r.expires_at, by: r.by })) });
  }

  async function invitationsRevoke(ctx: C, id: string, body: Body): Promise<Response> {
    const target = body['invitation'];
    if (typeof target !== 'number' || !Number.isSafeInteger(target) || target < 1) return fail(422, 'owner_access.invalid', { invitation: 'invalid' });
    return json({ id, revoked: await team.revokeInvitation(ctx, target, id) });
  }

  return {
    configured: (ctx) => keyOf(ctx) !== null,

    manifest(ctx) {
      return json({
        app_url: ownerAccessAppUrl(ctx),
        capabilities: { 'owner-access': { version: OWNER_ACCESS_VERSION, endpoint, configured: keyOf(ctx) !== null } },
      });
    },

    async handle(ctx) {
      const key = keyOf(ctx);
      if (key === null) return fail(503, 'owner_access.not_configured');
      const raw = await ctx.request.text();
      if (raw.length > OWNER_ACCESS_MAX_BODY) return fail(422, 'owner_access.invalid', { body: 'too_large' });
      // Verified on the exact bytes, in constant time, before anything reads them.
      const now = Math.floor(ctx.app.clock.now().getTime() / 1000);
      if (!(await verifyEventSignature(key, ctx.request.headers.get(SIGNATURE_HEADER), raw, { now }))) return fail(401, 'owner_access.bad_signature');

      let body: Body;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fail(422, 'owner_access.invalid', { body: 'not_an_object' });
        body = parsed as Body;
      } catch {
        return fail(422, 'owner_access.invalid', { body: 'not_json' });
      }
      if (body['v'] !== OWNER_ACCESS_VERSION) return fail(409, 'owner_access.version');
      const id = body['id'];
      if (typeof id !== 'string' || !/^[0-9A-Za-z_-]{10,64}$/.test(id)) return fail(422, 'owner_access.invalid', { id: 'invalid' });
      // Each id runs once: a replay inside the signature's window is refused before any op runs.
      if (!(await firstCall(ctx.container.make(dbTokens.database), id, now))) return fail(409, 'owner_access.replayed');

      switch (body['op']) {
        case 'owners.list':
          return ownersList(ctx, id);
        case 'owners.access_link':
          return ownersAccessLink(ctx, id, body);
        case 'invitations.create':
          return invitationsCreate(ctx, id, body);
        case 'invitations.list':
          return invitationsList(ctx, id);
        case 'invitations.revoke':
          return invitationsRevoke(ctx, id, body);
        default:
          return fail(404, 'owner_access.unknown_op');
      }
    },
  };
}
