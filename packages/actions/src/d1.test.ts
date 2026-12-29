import type { Database } from '@solobrand/db';
import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ActionPrincipal, ConfirmationBinding } from './contracts.js';
import {
  ACTION_CONFIRMATIONS_TABLE,
  ACTION_IDEMPOTENCY_TABLE,
  ACTION_INVOCATIONS_TABLE,
  AUDIT_FIELD_MAX,
  d1ActionStores,
  d1AuditSink,
  d1ConfirmationStore,
  d1IdempotencyStore,
  pruneActionTables,
} from './d1.js';
import { defineAction } from './define.js';
import { createActionRunner } from './runner.js';

/** The part of `Database` the stores use, over in-memory SQLite (the same SQL D1 runs). */
function memoryDb(): Database & { raw: BetterSqlite3.Database } {
  const raw = new BetterSqlite3(':memory:');
  return {
    raw,
    execute: async (sql: string, params: readonly unknown[] = []) => {
      const r = raw.prepare(sql).run(...params);
      return { changes: r.changes, lastRowId: Number(r.lastInsertRowid) };
    },
    first: async (sql: string, params: readonly unknown[] = []) => (raw.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null,
  } as unknown as Database & { raw: BetterSqlite3.Database };
}

const NOW = new Date('2026-12-21T12:00:00.000Z');
const binding: ConfirmationBinding = { action: 'bookings.delete_booking', principal: 'user:1', fingerprint: 'a'.repeat(64) };
const later = (ms: number): Date => new Date(NOW.getTime() + ms);

describe('confirmations in D1', () => {
  it('issues an unguessable id and keeps only its hash', async () => {
    const db = memoryDb();
    const store = d1ConfirmationStore(db);
    const id = await store.issue(binding, later(600_000));
    expect(id).toMatch(/^cf_[A-Za-z0-9_-]{43}$/);
    const rows = db.raw.prepare(`SELECT * FROM ${ACTION_CONFIRMATIONS_TABLE}`).all() as Record<string, unknown>[];
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(id.slice(3));
    expect(await store.issue(binding, later(600_000))).not.toBe(id);
  });

  it('is good once, for the same binding, before it expires', async () => {
    const store = d1ConfirmationStore(memoryDb());
    const id = await store.issue(binding, later(600_000));
    expect(await store.consume(id, binding, NOW)).toBe(true);
    expect(await store.consume(id, binding, NOW)).toBe(false);

    const other = await store.issue(binding, later(600_000));
    expect(await store.consume(other, { ...binding, principal: 'user:2' }, NOW)).toBe(false);
    // Spent by the failed try: the right caller cannot use it after someone tried it on.
    expect(await store.consume(other, binding, NOW)).toBe(false);

    const changed = await store.issue(binding, later(600_000));
    expect(await store.consume(changed, { ...binding, fingerprint: 'b'.repeat(64) }, NOW)).toBe(false);
    const action = await store.issue(binding, later(600_000));
    expect(await store.consume(action, { ...binding, action: 'bookings.cancel_booking' }, NOW)).toBe(false);

    const expiring = await store.issue(binding, later(600_000));
    expect(await store.consume(expiring, binding, later(600_000))).toBe(false);
  });

  it('refuses malformed and unknown ids without touching the table', async () => {
    const store = d1ConfirmationStore(memoryDb());
    expect(await store.consume("cf_x' OR 1=1 --", binding, NOW)).toBe(false);
    expect(await store.consume(`cf_${'A'.repeat(43)}`, binding, NOW)).toBe(false);
    expect(await store.consume(undefined as unknown as string, binding, NOW)).toBe(false);
  });

  it('of two concurrent uses of one id, only one wins', async () => {
    const store = d1ConfirmationStore(memoryDb());
    const id = await store.issue(binding, later(600_000));
    const results = await Promise.all([store.consume(id, binding, NOW), store.consume(id, binding, NOW), store.consume(id, binding, NOW)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('idempotency in D1', () => {
  it('keeps the first answer for 24 hours, per action, principal and key', async () => {
    let clock = NOW;
    const store = d1IdempotencyStore(memoryDb(), { now: () => clock });
    await store.put('a.do_it', 'user:1', 'key-000001', { fingerprint: 'f1', result: { ok: true, status: 200, data: { n: 1 } } }, NOW);
    await store.put('a.do_it', 'user:1', 'key-000001', { fingerprint: 'f2', result: { ok: true, status: 200, data: { n: 2 } } }, NOW);
    expect(await store.get('a.do_it', 'user:1', 'key-000001')).toEqual({ fingerprint: 'f1', result: { ok: true, status: 200, data: { n: 1 } } });
    expect(await store.get('a.do_it', 'user:2', 'key-000001')).toBeNull();
    expect(await store.get('a.other_thing', 'user:1', 'key-000001')).toBeNull();
    clock = later(24 * 3_600_000);
    expect(await store.get('a.do_it', 'user:1', 'key-000001')).toBeNull();
    // After the window the key is new again.
    await store.put('a.do_it', 'user:1', 'key-000001', { fingerprint: 'f3', result: { ok: true, status: 200 } }, clock);
    expect((await store.get('a.do_it', 'user:1', 'key-000001'))?.fingerprint).toBe('f3');
  });
});

describe('idempotency reservations (SB·6: put-if-absent, not read-then-run)', () => {
  it('of simultaneous reservations exactly one wins; the key reads as running until filled', async () => {
    const store = d1IdempotencyStore(memoryDb(), { now: () => NOW });
    const wins = await Promise.all([1, 2, 3].map(() => store.reserve?.('a.do_it', 'user:1', 'key-000002', 'f1', NOW)));
    expect(wins.filter(Boolean)).toHaveLength(1);
    expect(await store.get('a.do_it', 'user:1', 'key-000002')).toEqual({ fingerprint: 'f1', result: null });
    await store.put('a.do_it', 'user:1', 'key-000002', { fingerprint: 'f1', result: { ok: true, status: 200, data: 1 } }, NOW);
    expect(await store.get('a.do_it', 'user:1', 'key-000002')).toEqual({ fingerprint: 'f1', result: { ok: true, status: 200, data: 1 } });
    expect(await store.reserve?.('a.do_it', 'user:1', 'key-000002', 'f1', NOW)).toBe(false);
  });

  it('a released reservation, or one nobody finished within 5 minutes, frees the key', async () => {
    let clock = NOW;
    const store = d1IdempotencyStore(memoryDb(), { now: () => clock });
    expect(await store.reserve?.('a.do_it', 'user:1', 'key-000003', 'f1', NOW)).toBe(true);
    await store.release?.('a.do_it', 'user:1', 'key-000003');
    expect(await store.get('a.do_it', 'user:1', 'key-000003')).toBeNull();
    expect(await store.reserve?.('a.do_it', 'user:1', 'key-000003', 'f1', NOW)).toBe(true);
    clock = later(300_000);
    expect(await store.get('a.do_it', 'user:1', 'key-000003')).toBeNull();
    expect(await store.reserve?.('a.do_it', 'user:1', 'key-000003', 'f2', clock)).toBe(true);
  });
});

describe('audit in D1', () => {
  it('writes one row per entry, and cuts what is too big', async () => {
    const db = memoryDb();
    const sink = d1AuditSink(db);
    await sink.record({ action: 'a.do_it', principal: 'user:1', surface: 'mcp', via: { kind: 'app' }, input: { big: 'x'.repeat(AUDIT_FIELD_MAX) }, output: null, previous: null, status: 200, code: 'ok', at: NOW });
    const row = db.raw.prepare(`SELECT * FROM ${ACTION_INVOCATIONS_TABLE}`).get() as Record<string, unknown>;
    expect(row).toMatchObject({ action: 'a.do_it', principal: 'user:1', surface: 'mcp', via: '{"kind":"app"}', output: 'null', status: 200, code: 'ok', at: NOW.getTime() });
    expect(JSON.parse(row['input'] as string)).toMatchObject({ truncated: true });
  });
});

describe('the runner over D1, end to end', () => {
  const user: ActionPrincipal = { kind: 'user', id: 1, scopes: ['notes:write'], via: { kind: 'app' } };
  let ran = 0;
  const actions = [
    defineAction('notes.wipe_notes', { label: { es: 'Borrar notas', en: 'Wipe notes' }, input: { reason: 'string', pin: 'string|secret' }, output: { wiped: 'integer', pin: 'string|secret' }, who: { scope: 'notes:write' }, risk: 'confirm', undone_by: 'irreversible' }, {
      handle: (_c, input) => {
        ran++;
        return { wiped: 3, pin: input['pin'] };
      },
    }),
  ];

  it('confirm in two steps, replay by key, and a redacted audit and replay', async () => {
    const db = memoryDb();
    const runner = createActionRunner({ actions, ...d1ActionStores(db, { now: () => NOW }), now: () => NOW });
    const opts = { principal: user, surface: 'assistant' as const, context: null, idempotency_key: 'wipe-0001' };
    const input = { reason: 'year end', pin: '9876' };
    const first = await runner.run('notes.wipe_notes', input, opts);
    expect(first.error?.code).toBe('needs_confirmation');
    const done = await runner.run('notes.wipe_notes', input, { ...opts, confirm: true, confirmation_id: first.confirmation_id as string });
    expect(done).toMatchObject({ ok: true, data: { wiped: 3, pin: '9876' } });
    // The retry needs no new confirmation and does not run again (the key answers first).
    const retry = await runner.run('notes.wipe_notes', input, { ...opts, confirm: true, confirmation_id: first.confirmation_id as string });
    expect(retry).toMatchObject({ ok: true, replayed: true, data: { wiped: 3, pin: '[REDACTED]' } });
    expect(ran).toBe(1);

    const everything = JSON.stringify([
      db.raw.prepare(`SELECT * FROM ${ACTION_INVOCATIONS_TABLE}`).all(),
      db.raw.prepare(`SELECT * FROM ${ACTION_IDEMPOTENCY_TABLE}`).all(),
      db.raw.prepare(`SELECT * FROM ${ACTION_CONFIRMATIONS_TABLE}`).all(),
    ]);
    expect(everything).not.toContain('9876');
    expect(db.raw.prepare(`SELECT code FROM ${ACTION_INVOCATIONS_TABLE} ORDER BY id`).all()).toEqual([{ code: 'needs_confirmation' }, { code: 'ok' }]);
  });
});

describe('the runner over D1, simultaneous calls with one key', () => {
  it('only one runs; the other is told it is still running; a failed run frees the key for a retry', async () => {
    const db = memoryDb();
    let runs = 0;
    let failNext = false;
    const slow = defineAction(
      'notes.archive_notes',
      { label: { es: 'Archivar', en: 'Archive' }, input: { year: 'integer' }, who: { scope: 'notes:write' }, risk: 'safe', undone_by: 'notes.archive_notes', approval: 'none' },
      {
        handle: async () => {
          runs++;
          await new Promise((r) => setTimeout(r, 20));
          if (failNext) {
            failNext = false;
            throw new Error('boom');
          }
          return { archived: runs };
        },
      },
    );
    const runner = createActionRunner({ actions: [slow], ...d1ActionStores(db, { now: () => NOW }), now: () => NOW });
    const opts = { principal: { kind: 'user' as const, id: 1, scopes: ['notes:write'], via: { kind: 'app' as const } }, surface: 'mcp' as const, context: null, idempotency_key: 'archive-0001', locale: 'en' as const };
    const [a, b] = await Promise.all([runner.run('notes.archive_notes', { year: 2026 }, opts), runner.run('notes.archive_notes', { year: 2026 }, opts)]);
    expect(runs).toBe(1);
    const loser = a.ok ? b : a;
    expect(loser).toMatchObject({ ok: false, status: 409, error: { code: 'conflict', message: 'A call with that idempotency key is still running. Try again in a moment.' } });
    expect((await runner.run('notes.archive_notes', { year: 2026 }, opts)).replayed).toBe(true);

    failNext = true;
    const retryOpts = { ...opts, idempotency_key: 'archive-0002' };
    expect((await runner.run('notes.archive_notes', { year: 2025 }, retryOpts)).error?.code).toBe('failed');
    const again = await runner.run('notes.archive_notes', { year: 2025 }, retryOpts);
    expect(again.ok).toBe(true);
    expect(again.replayed).toBeUndefined();
  });
});

describe('pruneActionTables', () => {
  it('drops audit past 90 days, spent or expired confirmations and stale keys; keeps the rest', async () => {
    const db = memoryDb();
    const sink = d1AuditSink(db);
    const entry = { action: 'a.do_it', principal: 'user:1', surface: 'mcp' as const, via: { kind: 'app' as const }, input: {}, output: null, previous: null, status: 200, code: 'ok' as const };
    await sink.record({ ...entry, at: new Date(NOW.getTime() - 91 * 86_400_000) });
    await sink.record({ ...entry, at: new Date(NOW.getTime() - 89 * 86_400_000) });
    const confirmations = d1ConfirmationStore(db);
    const spent = await confirmations.issue(binding, later(600_000));
    await confirmations.consume(spent, binding, NOW);
    await confirmations.issue(binding, later(-1));
    const live = await confirmations.issue(binding, later(600_000));
    const keys = d1IdempotencyStore(db);
    await keys.put('a.do_it', 'user:1', 'old-key-01', { fingerprint: 'f', result: { ok: true, status: 200 } }, later(-25 * 3_600_000));
    await keys.put('a.do_it', 'user:1', 'new-key-01', { fingerprint: 'f', result: { ok: true, status: 200 } }, NOW);

    expect(await pruneActionTables(db, { now: NOW })).toEqual({ invocations: 1, confirmations: 2, approvals: 0, idempotency: 1, creditSpend: 0, publicCredits: 0 });
    expect(await confirmations.consume(live, binding, NOW)).toBe(true);
    expect(await pruneActionTables(db, { now: NOW, keepDays: 30 })).toMatchObject({ invocations: 1 });
    await expect(pruneActionTables(db, { now: NOW, keepDays: 0 })).rejects.toThrow(/keepDays/);
  });
});
