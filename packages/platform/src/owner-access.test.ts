/** owner-access@1, the app's side (P24-167): the contract docs/es/owner-access.md fixes, once. */
import { authTokens } from '@solobrand/auth';
import { ok, err, AppError, type Result } from '@solobrand/core';
import { dbTokens, type Database } from '@solobrand/db';
import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { claimSignedCall, ownerAccess, OWNER_ACCESS_CALLS_TABLE, OWNER_ACCESS_ENDPOINT, type OwnerAccessContext, type OwnerAccessOwner, type OwnerAccessTeam } from './owner-access.js';
import { signEvent } from './signature.js';

const KEY = 'k'.repeat(32);
const NOW = new Date('2026-12-08T12:00:00.000Z');
const T = Math.floor(NOW.getTime() / 1000);
const CALL = '01JDXQ7Z8R6K3M2N4P5Q6R7S8T';

type Link = Result<{ link: string; expires_at: string }>;

/** The part of `Database` the replay ledger uses, over in-memory SQLite (the same SQL D1 runs). */
function memoryDb(): Database {
  const raw = new BetterSqlite3(':memory:');
  return {
    execute: async (sql: string, params: readonly unknown[] = []) => {
      const r = raw.prepare(sql).run(...params);
      return { changes: r.changes, lastRowId: Number(r.lastInsertRowid) };
    },
    first: async (sql: string, params: readonly unknown[] = []) => (raw.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null,
  } as unknown as Database;
}

interface Fake {
  ctx: (body: string, headers?: Record<string, string>) => OwnerAccessContext;
  audits: unknown[];
  revoked: number[];
}

const OWNERS: OwnerAccessOwner[] = [
  { id: 7, email: 'hilde@example.com', name: 'Hilde', active: true, titular: false, since: '2026-12-01T09:30:00.000Z' },
  { id: 1, email: 'ana@example.com', name: 'Ana', active: true, titular: true, since: '2026-11-30T10:00:00.000Z' },
  { id: 9, email: 'old@example.com', name: null, active: false, titular: false, since: '2026-11-30T11:00:00.000Z' },
];

function setup(opts: { env?: Record<string, unknown>; link?: ((id: number) => Promise<Link>) | null; now?: Date } = {}): Fake & { oa: ReturnType<typeof ownerAccess>; db: Database; clock: { at: Date } } {
  const audits: unknown[] = [];
  const db = memoryDb();
  const clock = { at: opts.now ?? NOW };
  const revoked: number[] = [];
  const accounts = opts.link === null ? {} : { issuePasswordResetLink: opts.link ?? (async () => ok({ link: 'https://app.example.com/auth/reset-password?token=x', expires_at: '2026-12-08T13:00:00.000Z' })) };
  const ctx = (body: string, headers: Record<string, string> = {}): OwnerAccessContext => ({
    request: new Request(`https://app.example.com${OWNER_ACCESS_ENDPOINT}`, { method: 'POST', body, headers }),
    app: { env: { SOLOBRAND_OWNER_ACCESS_KEY: KEY, APP_URL: 'https://app.example.com/x', ...(opts.env ?? {}) }, clock: { now: () => clock.at } } as OwnerAccessContext['app'],
    container: {
      make: ((t: unknown) => {
        if (t === authTokens.accounts) return accounts;
        if (t === dbTokens.database) return db;
        throw new Error('unexpected token');
      }) as OwnerAccessContext['container']['make'],
    },
  });
  const team: OwnerAccessTeam = {
    listOwners: async () => OWNERS,
    createInvitation: async (_ctx, input, call): ReturnType<OwnerAccessTeam['createInvitation']> => {
      if (typeof input.email !== 'string' || !input.email.includes('@')) return { invalid: { email: 'invalid' } };
      const role = input.role;
      if (role !== 'owner' && role !== 'admin') return { invalid: { role: 'role_invalid' } };
      audits.push({ action: 'team.invite', call, role });
      return { invitation: { id: 12, email: input.email, role, expires_at: '2026-12-15T12:00:00.000Z' }, link: 'https://app.example.com/invitacion/tok' };
    },
    listInvitations: async () => [
      { id: 12, email: 'a@example.com', role: 'owner', expires_at: '2026-12-15T12:00:00.000Z', by: 'solobrand' },
      { id: 13, email: 'b@example.com', role: 'agent', expires_at: '2026-12-01T12:00:00.000Z', by: 3 },
    ],
    revokeInvitation: async (_ctx, invitation) => {
      revoked.push(invitation);
      return invitation === 12;
    },
    auditAccessLink: async (_ctx, owner, call, expiresAt) => {
      audits.push({ action: 'team.access_link', owner: owner.id, call, expiresAt });
    },
  };
  return { oa: ownerAccess(team), ctx, audits, revoked, db, clock };
}

async function call(f: ReturnType<typeof setup>, payload: unknown, opts: { key?: string; t?: number; raw?: string; keepCalls?: boolean } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  // The fixtures reuse one id (CALL) for what are separate SoloBrand calls: forget it between them,
  // except where a test is about the replay ledger itself (keepCalls).
  if (opts.keepCalls !== true) await f.db.execute(`DELETE FROM ${OWNER_ACCESS_CALLS_TABLE}`).catch(() => undefined);
  const raw = opts.raw ?? JSON.stringify(payload);
  const sig = await signEvent(opts.key ?? KEY, opts.t ?? T, raw);
  const res = await f.oa.handle(f.ctx(raw, { 'X-SoloBrand-Signature': sig, 'Content-Type': 'application/json' }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('owner-access@1 manifest', () => {
  it('declares the capability, its endpoint, configured and app_url; no secrets', async () => {
    const f = setup();
    const res = f.oa.manifest(f.ctx(''));
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ app_url: 'https://app.example.com', capabilities: { 'owner-access': { version: 1, endpoint: OWNER_ACCESS_ENDPOINT, configured: true } } });
  });
  it('a short or missing key is not configured; no APP_URL is null', async () => {
    const f = setup({ env: { SOLOBRAND_OWNER_ACCESS_KEY: 'short', APP_URL: '' } });
    expect(await f.oa.manifest(f.ctx('')).json()).toMatchObject({ app_url: null, capabilities: { 'owner-access': { configured: false } } });
    expect(f.oa.configured(f.ctx(''))).toBe(false);
  });
});

describe('owner-access@1 envelope', () => {
  it('503 not_configured without a key, before reading anything', async () => {
    const f = setup({ env: { SOLOBRAND_OWNER_ACCESS_KEY: undefined } });
    const r = await call(f, { v: 1, op: 'owners.list', id: CALL });
    expect(r).toEqual({ status: 503, body: { error: { code: 'owner_access.not_configured' } } });
  });
  it('401 bad_signature: wrong key, stale timestamp, no header', async () => {
    const f = setup();
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { key: 'x'.repeat(32) })).status).toBe(401);
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { t: T - 301 })).body).toEqual({ error: { code: 'owner_access.bad_signature' } });
    const res = await f.oa.handle(f.ctx('{}'));
    expect(res.status).toBe(401);
  });
  it('422 for a body too large, not JSON or not an object; 409 for another v; 422 for a bad id; 404 unknown_op', async () => {
    const f = setup();
    expect((await call(f, null, { raw: 'x'.repeat(8_193) })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { body: 'too_large' } } });
    expect((await call(f, null, { raw: '{nope' })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { body: 'not_json' } } });
    expect((await call(f, [1])).body).toEqual({ error: { code: 'owner_access.invalid', errors: { body: 'not_an_object' } } });
    expect((await call(f, { v: 2, op: 'owners.list', id: CALL })).status).toBe(409);
    expect((await call(f, { v: 1, op: 'owners.list', id: 'short' })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { id: 'invalid' } } });
    expect((await call(f, { v: 1, op: 'owners.delete', id: CALL })).body).toEqual({ error: { code: 'owner_access.unknown_op' } });
  });
});

describe('owner-access@1 operations', () => {
  it('owners.list: every owner, the titular first, the contract fields only', async () => {
    const r = await call(setup(), { v: 1, op: 'owners.list', id: CALL });
    expect(r.status).toBe(200);
    expect(r.body['id']).toBe(CALL);
    expect((r.body['owners'] as OwnerAccessOwner[]).map((o) => o.id)).toEqual([1, 7, 9]);
    expect((r.body['owners'] as OwnerAccessOwner[])[0]).toEqual(OWNERS[1]);
  });

  it('invitations.create: role defaults to owner, 201 with the link once; the app validates', async () => {
    const f = setup();
    const r = await call(f, { v: 1, op: 'invitations.create', id: CALL, email: 'hilde@example.com', name: 'Hilde' });
    expect(r).toEqual({ status: 201, body: { id: CALL, invitation: { id: 12, email: 'hilde@example.com', role: 'owner', expires_at: '2026-12-15T12:00:00.000Z' }, link: 'https://app.example.com/invitacion/tok' } });
    expect(f.audits).toEqual([{ action: 'team.invite', call: CALL, role: 'owner' }]);
    expect((await call(f, { v: 1, op: 'invitations.create', id: CALL, email: 'nope' })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { email: 'invalid' } } });
    expect((await call(f, { v: 1, op: 'invitations.create', id: CALL, email: 'a@b.co', role: 'god' })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { role: 'role_invalid' } } });
  });

  it('invitations.list: only the pending ones still valid, without links', async () => {
    const r = await call(setup(), { v: 1, op: 'invitations.list', id: CALL });
    expect(r.body).toEqual({ id: CALL, invitations: [{ id: 12, email: 'a@example.com', role: 'owner', expires_at: '2026-12-15T12:00:00.000Z', by: 'solobrand' }] });
  });

  it('invitations.revoke: revoked true / false (not an error); a bad id is 422', async () => {
    const f = setup();
    expect((await call(f, { v: 1, op: 'invitations.revoke', id: CALL, invitation: 12 })).body).toEqual({ id: CALL, revoked: true });
    expect((await call(f, { v: 1, op: 'invitations.revoke', id: CALL, invitation: 99 })).body).toEqual({ id: CALL, revoked: false });
    expect((await call(f, { v: 1, op: 'invitations.revoke', id: CALL, invitation: '12' })).status).toBe(422);
    expect(f.revoked).toEqual([12, 99]);
  });

  it('owners.access_link: an active owner gets the https link, echoed, audited without it', async () => {
    const f = setup();
    const r = await call(f, { v: 1, op: 'owners.access_link', id: CALL, owner: 7 });
    expect(r).toEqual({ status: 200, body: { id: CALL, owner: { id: 7, email: 'hilde@example.com', name: 'Hilde' }, link: 'https://app.example.com/auth/reset-password?token=x', expires_at: '2026-12-08T13:00:00.000Z' } });
    expect(f.audits).toEqual([{ action: 'team.access_link', owner: 7, call: CALL, expiresAt: '2026-12-08T13:00:00.000Z' }]);
    expect(JSON.stringify(f.audits)).not.toContain('token=');
  });

  it('owners.access_link: never 404 for a bad owner — 422 invalid / not_an_active_owner', async () => {
    const f = setup();
    expect((await call(f, { v: 1, op: 'owners.access_link', id: CALL, owner: 'x' })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { owner: 'invalid' } } });
    expect((await call(f, { v: 1, op: 'owners.access_link', id: CALL, owner: 9 })).body).toEqual({ error: { code: 'owner_access.invalid', errors: { owner: 'not_an_active_owner' } } });
    expect((await call(f, { v: 1, op: 'owners.access_link', id: CALL, owner: 404 })).status).toBe(422);
  });

  it('owners.access_link: 503 no_app_url when auth refuses for APP_URL or the link is not https; 404 without the service method', async () => {
    const missing = setup({ link: async () => err(new AppError('unavailable', 'auth.app_url_missing')) });
    expect((await call(missing, { v: 1, op: 'owners.access_link', id: CALL, owner: 1 })).body).toEqual({ error: { code: 'owner_access.no_app_url' } });
    const http = setup({ link: async () => ok({ link: 'http://localhost:8787/auth/reset-password?token=x', expires_at: 'x' }) });
    expect((await call(http, { v: 1, op: 'owners.access_link', id: CALL, owner: 1 })).body).toEqual({ error: { code: 'owner_access.no_app_url' } });
    expect(http.audits).toEqual([]);
    const other = setup({ link: async () => err(new AppError('not_found', 'auth.user_not_found')) });
    expect((await call(other, { v: 1, op: 'owners.access_link', id: CALL, owner: 1 })).status).toBe(422);
    const none = setup({ link: null });
    expect((await call(none, { v: 1, op: 'owners.access_link', id: CALL, owner: 1 })).body).toEqual({ error: { code: 'owner_access.unknown_op' } });
  });
});

describe('owner-access@1: each call id runs once (P24-249)', () => {
  it('a replayed signed call is refused with 409 replayed and runs nothing; another id runs', async () => {
    const f = setup();
    const first = await call(f, { v: 1, op: 'owners.access_link', id: CALL, owner: 7 }, { keepCalls: true });
    expect(first.status).toBe(200);
    const again = await call(f, { v: 1, op: 'owners.access_link', id: CALL, owner: 7 }, { keepCalls: true });
    expect(again).toEqual({ status: 409, body: { error: { code: 'owner_access.replayed' } } });
    expect(f.audits).toHaveLength(1);
    expect((await call(f, { v: 1, op: 'owners.access_link', id: '01JDXQ7Z8R6K3M2N4P5Q6R7S8V', owner: 7 }, { keepCalls: true })).status).toBe(200);
  });

  it('a bad signature records nothing: the real call with that id still runs', async () => {
    const f = setup();
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { key: 'x'.repeat(32), keepCalls: true })).status).toBe(401);
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { keepCalls: true })).status).toBe(200);
  });

  it('an id is forgotten only once no signature could carry it any more (twice the 300 s window)', async () => {
    const f = setup();
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { keepCalls: true })).status).toBe(200);
    f.clock.at = new Date(NOW.getTime() + 600_000);
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { t: T + 600, keepCalls: true })).status).toBe(409);
    f.clock.at = new Date(NOW.getTime() + 601_000);
    expect((await call(f, { v: 1, op: 'owners.list', id: CALL }, { t: T + 601, keepCalls: true })).status).toBe(200);
  });
});

describe('owner-access@1: other capabilities in the same manifest (actions@1, M10)', () => {
  it('lists them next to owner-access, which they cannot replace', async () => {
    const f = setup();
    const team = { listOwners: async () => OWNERS } as unknown as OwnerAccessTeam;
    const oa = ownerAccess(team, { capabilities: () => ({ actions: { version: 1, endpoint: '/api/solobrand/actions', configured: true }, 'owner-access': { configured: 'hijacked' } }) });
    const body = (await oa.manifest(f.ctx('')).json()) as { capabilities: Record<string, unknown> };
    expect(body.capabilities).toEqual({
      actions: { version: 1, endpoint: '/api/solobrand/actions', configured: true },
      'owner-access': { version: 1, endpoint: OWNER_ACCESS_ENDPOINT, configured: true },
    });
  });
});

describe('claimSignedCall: the one-use ledger of every signed door', () => {
  it('once per id and table, within the window; each door its own table', async () => {
    const db = memoryDb();
    expect(await claimSignedCall(db, 'sb_actions_calls', CALL, T)).toBe(true);
    expect(await claimSignedCall(db, 'sb_actions_calls', CALL, T + 10)).toBe(false);
    expect(await claimSignedCall(db, OWNER_ACCESS_CALLS_TABLE, CALL, T + 10)).toBe(true);
    // Past twice the signature's window the id is forgotten (its signature can no longer pass).
    expect(await claimSignedCall(db, 'sb_actions_calls', CALL, T + 601)).toBe(true);
  });

  it('of simultaneous deliveries of one call, exactly one passes', async () => {
    const db = memoryDb();
    const results = await Promise.all(Array.from({ length: 6 }, () => claimSignedCall(db, 'sb_actions_calls', CALL, T)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('refuses a table name that is not a door ledger (never SQL from outside)', async () => {
    const db = memoryDb();
    for (const table of ['users', 'sb_x; DROP TABLE users', 'SB_CALLS', '']) await expect(claimSignedCall(db, table, CALL, T)).rejects.toThrow(/ledger table/);
  });
});
