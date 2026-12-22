import type { Database } from '@solobrand/db';
import BetterSqlite3 from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import type { ActionPrincipal } from './contracts.js';
import { ACTION_CREDIT_SPEND_TABLE, creditCaps, creditsSpentToday, d1CreditGate, pruneCreditSpend, setCreditCap } from './credits.js';
import { d1ActionStores } from './d1.js';
import { defineAction } from './define.js';
import { createActionRunner } from './runner.js';

function memoryDb(): Database & { raw: BetterSqlite3.Database } {
  const raw = new BetterSqlite3(':memory:');
  return {
    raw,
    execute: async (sql: string, params: readonly unknown[] = []) => {
      const r = raw.prepare(sql).run(...params);
      return { changes: r.changes, lastRowId: Number(r.lastInsertRowid) };
    },
    first: async (sql: string, params: readonly unknown[] = []) => (raw.prepare(sql).get(...params) as Record<string, unknown> | undefined) ?? null,
    select: async (sql: string, params: readonly unknown[] = []) => raw.prepare(sql).all(...params) as Record<string, unknown>[],
  } as unknown as Database & { raw: BetterSqlite3.Database };
}

const NOW = new Date('2026-12-21T12:00:00.000Z');
const member = (id: number): ActionPrincipal => ({ kind: 'user', id, scopes: ['notes:read'], via: { kind: 'app' } });
const buyer = (id: number): ActionPrincipal => ({ kind: 'buyer', id, scopes: ['notes:read'], via: { kind: 'app' } });

function app(db: Database, clock: { at: Date }, behaviour: { fail?: boolean } = {}) {
  let runs = 0;
  const summarize = defineAction(
    'notes.summarize_notes',
    { label: { es: 'Resumir', en: 'Summarize' }, kind: 'read', who: { user: true, scope: 'notes:read', buyer: true }, risk: 'safe', undone_by: 'nothing', credits: 'metered', services: ['ai.summarize'] },
    {
      handle: async () => {
        runs++;
        await new Promise((r) => setTimeout(r, 5));
        if (behaviour.fail) throw new Error('ai down');
        return { summary: 'ok' };
      },
    },
  );
  const translate = defineAction('notes.translate_notes', { label: { es: 'Traducir', en: 'Translate' }, kind: 'read', who: { scope: 'notes:read' }, risk: 'safe', undone_by: 'nothing', credits: 'fixed', services: ['ai.translate'] }, { handle: () => ({ ok: true }) });
  const runner = createActionRunner({ actions: [summarize, translate], credits: d1CreditGate(db, { now: () => clock.at }), ...d1ActionStores(db, { now: () => clock.at }), now: () => clock.at });
  return { runner, runs: () => runs };
}

describe('credit caps (design §6: without a cap it does not switch on)', () => {
  it('no cap: credit_cap_missing, and the MCP does not list it; nothing runs', async () => {
    const db = memoryDb();
    const { runner, runs } = app(db, { at: NOW });
    const res = await runner.run('notes.summarize_notes', {}, { principal: member(1), surface: 'mcp', context: null });
    expect(res).toMatchObject({ ok: false, status: 403, error: { code: 'credit_cap_missing' } });
    expect(await runner.available({ principal: member(1), surface: 'mcp', context: null })).toEqual([]);
    expect(runs()).toBe(0);
  });

  it('per principal per UTC day; the next day starts again; others have their own', async () => {
    const db = memoryDb();
    const clock = { at: NOW };
    await setCreditCap(db, '*', { daily: 5, perCall: 2 }, NOW);
    const { runner } = app(db, clock);
    const call = (p: ActionPrincipal) => runner.run('notes.summarize_notes', {}, { principal: p, surface: 'mcp', context: null });
    expect((await call(member(1))).ok).toBe(true);
    expect((await call(member(1))).ok).toBe(true);
    expect(await call(member(1))).toMatchObject({ status: 429, error: { code: 'credit_cap_reached' } });
    expect(await creditsSpentToday(db, 'user:1', NOW)).toBe(4);
    expect((await call(member(2))).ok).toBe(true);
    expect((await call(buyer(1))).ok).toBe(true); // buyer 1 is not user 1
    clock.at = new Date('2026-12-22T00:00:01.000Z');
    expect((await call(member(1))).ok).toBe(true);
  });

  it("an action's own cap wins over '*'; removing it falls back; removing all switches it off", async () => {
    const db = memoryDb();
    await setCreditCap(db, '*', { daily: 100, perCall: 1 }, NOW);
    await setCreditCap(db, 'notes.summarize_notes', { daily: 3, perCall: 3 }, NOW);
    expect(await creditCaps(db)).toEqual({ '*': { daily: 100, perCall: 1 }, 'notes.summarize_notes': { daily: 3, perCall: 3 } });
    const { runner } = app(db, { at: NOW });
    const opts = { principal: member(1), surface: 'mcp' as const, context: null };
    expect((await runner.run('notes.summarize_notes', {}, opts)).ok).toBe(true);
    expect((await runner.run('notes.summarize_notes', {}, opts)).error?.code).toBe('credit_cap_reached');
    await setCreditCap(db, 'notes.summarize_notes', null);
    expect((await runner.run('notes.summarize_notes', {}, opts)).ok).toBe(true);
    await setCreditCap(db, '*', null);
    expect((await runner.run('notes.translate_notes', {}, opts)).error?.code).toBe('credit_cap_missing');
  });

  it('simultaneous calls cannot both pass the cap (the hold is one conditional UPDATE)', async () => {
    const db = memoryDb();
    await setCreditCap(db, '*', { daily: 3, perCall: 1 }, NOW);
    const { runner, runs } = app(db, { at: NOW });
    const results = await Promise.all(Array.from({ length: 8 }, () => runner.run('notes.summarize_notes', {}, { principal: member(1), surface: 'mcp', context: null })));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
    expect(results.filter((r) => r.error?.code === 'credit_cap_reached')).toHaveLength(5);
    expect(runs()).toBe(3);
    expect(await creditsSpentToday(db, 'user:1', NOW)).toBe(3);
  });

  it('a run that fails gives its hold back; an idempotent replay holds nothing', async () => {
    const db = memoryDb();
    await setCreditCap(db, '*', { daily: 2, perCall: 2 }, NOW);
    const failing = app(db, { at: NOW }, { fail: true });
    expect((await failing.runner.run('notes.summarize_notes', {}, { principal: member(1), surface: 'mcp', context: null })).error?.code).toBe('failed');
    expect(await creditsSpentToday(db, 'user:1', NOW)).toBe(0);
    const { runner } = app(db, { at: NOW });
    const opts = { principal: member(1), surface: 'mcp' as const, context: null, idempotency_key: 'sum-000001' };
    expect((await runner.run('notes.summarize_notes', {}, opts)).ok).toBe(true);
    expect((await runner.run('notes.summarize_notes', {}, opts)).replayed).toBe(true);
    expect(await creditsSpentToday(db, 'user:1', NOW)).toBe(2);
  });

  it('guests never spend credits (they share one principal), and do not see what spends', async () => {
    const db = memoryDb();
    await setCreditCap(db, '*', { daily: 100, perCall: 1 }, NOW);
    const open = defineAction('notes.suggest_notes', { label: { es: 'Sugerir', en: 'Suggest' }, kind: 'read', who: { public: true }, risk: 'safe', undone_by: 'nothing', credits: 'metered', services: ['ai.suggest'] }, { handle: () => ({}) });
    const runner = createActionRunner({ actions: [open], credits: d1CreditGate(db, { now: () => NOW }) });
    const guest: ActionPrincipal = { kind: 'guest', id: null, scopes: '*', via: { kind: 'app' } };
    expect((await runner.run('notes.suggest_notes', {}, { principal: guest, surface: 'mcp', context: null })).error?.code).toBe('forbidden');
    expect(await runner.available({ principal: guest, surface: 'mcp', context: null })).toEqual([]);
    expect(await creditsSpentToday(db, 'guest', NOW)).toBe(0);
    expect((await runner.run('notes.suggest_notes', {}, { principal: member(1), surface: 'mcp', context: null })).ok).toBe(true);
  });

  it('a buyer on the screen is an end user: capped; a guest on the screen never spends (SB·6b)', async () => {
    const db = memoryDb();
    await setCreditCap(db, '*', { daily: 2, perCall: 2 }, NOW);
    const { runner, runs } = app(db, { at: NOW });
    const screenBuyer = { ...buyer(5), scopes: '*' as const };
    expect((await runner.run('notes.summarize_notes', {}, { principal: screenBuyer, surface: 'ui', context: null })).ok).toBe(true);
    expect((await runner.run('notes.summarize_notes', {}, { principal: screenBuyer, surface: 'ui', context: null })).error?.code).toBe('credit_cap_reached');
    expect(await creditsSpentToday(db, 'buyer:5', NOW)).toBe(2);
    const open = defineAction('notes.suggest_notes', { label: { es: 'Sugerir', en: 'Suggest' }, kind: 'read', who: { public: true }, risk: 'safe', undone_by: 'nothing', credits: 'metered', services: ['ai.suggest'] }, { handle: () => ({}) });
    const pub = createActionRunner({ actions: [open], credits: d1CreditGate(db, { now: () => NOW }) });
    const guest: ActionPrincipal = { kind: 'guest', id: null, scopes: '*', via: { kind: 'app' } };
    expect((await pub.run('notes.suggest_notes', {}, { principal: guest, surface: 'ui', context: null })).error?.code).toBe('forbidden');
    expect(runs()).toBe(1);
  });

  it('the screen and SoloBrand itself are not end users: no cap applies there', async () => {
    const db = memoryDb();
    const { runner } = app(db, { at: NOW });
    expect((await runner.run('notes.summarize_notes', {}, { principal: { ...member(1), scopes: '*' }, surface: 'ui', context: null })).ok).toBe(true);
  });

  it('refuses a cap that is not one', async () => {
    const db = memoryDb();
    await expect(setCreditCap(db, '*', { daily: 0, perCall: 1 })).rejects.toThrow(/credit cap/);
    await expect(setCreditCap(db, '*', { daily: 2, perCall: 3 })).rejects.toThrow(/credit cap/);
    await expect(setCreditCap(db, '*', { daily: 1.5, perCall: 1 })).rejects.toThrow(/credit cap/);
    await expect(setCreditCap(db, '*', { daily: 10_000_000, perCall: 1 })).rejects.toThrow(/credit cap/);
    await expect(setCreditCap(db, "notes'; DROP TABLE x; --", { daily: 2, perCall: 1 })).rejects.toThrow(/not an action id/);
  });

  it('old spend rows are pruned', async () => {
    const db = memoryDb();
    await setCreditCap(db, '*', { daily: 9, perCall: 1 }, NOW);
    const old = { at: new Date('2026-08-01T10:00:00.000Z') };
    await app(db, old).runner.run('notes.summarize_notes', {}, { principal: member(1), surface: 'mcp', context: null });
    await app(db, { at: NOW }).runner.run('notes.summarize_notes', {}, { principal: member(1), surface: 'mcp', context: null });
    expect(await pruneCreditSpend(db, { now: NOW })).toBe(1);
    expect(db.raw.prepare(`SELECT day FROM ${ACTION_CREDIT_SPEND_TABLE}`).all()).toEqual([{ day: '2026-12-21' }]);
  });
});
