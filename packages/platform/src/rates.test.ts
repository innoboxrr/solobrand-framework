import { DatabaseSync } from 'node:sqlite';
import { convert, err, money, ok, type Result } from '@solobrand/core';
import { createSchema, type Database, type Primitive, type Row } from '@solobrand/db';
import { describe, expect, it } from 'vitest';
import type { PlatformClient } from './index.js';
import { platformMigrations } from './outbox.js';
import { RATES_MAX_AGE_MS, isStaleRate, readExchangeRates, readRatesAnswer, refreshExchangeRates } from './rates.js';

function sqlite(): Database {
  const raw = new DatabaseSync(':memory:');
  const schema = createSchema();
  for (const m of platformMigrations) m.up(schema);
  for (const sql of schema.toSql()) raw.exec(sql);
  const bind = (params: readonly Primitive[]) => params.map((p) => (typeof p === 'boolean' ? Number(p) : p));
  const db = {
    async select<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return raw.prepare(sql).all(...bind(params)) as unknown as T[];
    },
    async first<T extends Row = Row>(sql: string, params: readonly Primitive[] = []) {
      return (raw.prepare(sql).get(...bind(params)) as T | undefined) ?? null;
    },
    async execute(sql: string, params: readonly Primitive[] = []) {
      const r = raw.prepare(sql).run(...bind(params));
      return { changes: Number(r.changes), lastRowId: r.lastInsertRowid === undefined ? null : Number(r.lastInsertRowid) };
    },
    async batch(statements: readonly { sql: string; params?: readonly Primitive[] }[]) {
      return statements.map((s) => {
        const r = raw.prepare(s.sql).run(...bind(s.params ?? []));
        return { changes: Number(r.changes), lastRowId: r.lastInsertRowid === undefined ? null : Number(r.lastInsertRowid) };
      });
    },
  };
  return db as unknown as Database;
}

function client(answer: () => Result<unknown>): PlatformClient & { calls: { service: string; input: unknown }[] } {
  const calls: { service: string; input: unknown }[] = [];
  return {
    calls,
    services: {
      async call(service: string, input: Readonly<Record<string, unknown>>) {
        calls.push({ service, input });
        return answer();
      },
    },
  } as unknown as PlatformClient & { calls: { service: string; input: unknown }[] };
}

const NOW = new Date('2026-12-01T06:00:00.000Z');
const ECB = { base: 'MXN', as_of: '2026-11-30', source: 'ecb', rates: { USD: 5_731_000, EUR: 5_002_000 } };

describe('exchange rates', () => {
  it('fetches fx.rates once a day, writes every rate, and convert() uses them for display', async () => {
    const db = sqlite();
    const c = client(() => ok(ECB));
    expect(await refreshExchangeRates(c, db, { base: 'MXN', quotes: ['USD', 'EUR', 'MXN'], now: NOW })).toEqual({ status: 'updated', asOf: '2026-11-30' });
    expect(c.calls).toEqual([{ service: 'fx.rates', input: { base: 'MXN', quotes: ['USD', 'EUR'] } }]);
    const rates = await readExchangeRates(db);
    expect(rates).toEqual([
      { base: 'MXN', quote: 'EUR', rate_e8: 5_002_000, asOf: '2026-11-30', source: 'ecb' },
      { base: 'MXN', quote: 'USD', rate_e8: 5_731_000, asOf: '2026-11-30', source: 'ecb' },
    ]);
    expect(convert(money(450_000_000, 'MXN'), 'USD', rates)?.money).toEqual({ minor: 25_789_500, currency: 'USD' });
    // A few hours later the cron asks nothing; a day later it refreshes (the same rows, updated).
    expect((await refreshExchangeRates(c, db, { base: 'MXN', quotes: ['USD'], now: new Date(NOW.getTime() + 3_600_000) })).status).toBe('fresh');
    expect(c.calls).toHaveLength(1);
    await refreshExchangeRates(c, db, { base: 'MXN', quotes: ['USD'], now: new Date(NOW.getTime() + RATES_MAX_AGE_MS + 1) });
    expect(c.calls).toHaveLength(2);
    expect(await readExchangeRates(db)).toHaveLength(2);
  });

  it('a failure or a bad answer keeps the last rates', async () => {
    const db = sqlite();
    await refreshExchangeRates(client(() => ok(ECB)), db, { base: 'MXN', quotes: ['USD'], now: NOW });
    const later = new Date(NOW.getTime() + 2 * RATES_MAX_AGE_MS);
    const down = await refreshExchangeRates(client(() => err({ code: 'unavailable', messageKey: 'platform.unavailable' }) as Result<unknown>), db, { base: 'MXN', quotes: ['USD'], now: later });
    expect(down).toEqual({ status: 'failed', asOf: null, messageKey: 'platform.unavailable' });
    const bad = await refreshExchangeRates(client(() => ok({ base: 'USD', as_of: '2026-12-01', source: 'x', rates: { MXN: 1 } })), db, { base: 'MXN', quotes: ['USD'], now: later });
    expect(bad.status).toBe('failed');
    expect((await readExchangeRates(db)).map((r) => r.asOf)).toEqual(['2026-11-30', '2026-11-30']);
  });

  it('checks the service answer and says when a rate is stale', () => {
    expect(readRatesAnswer(ECB)).toEqual(ECB);
    expect(readRatesAnswer({ ...ECB, rates: { USD: 0.057, usd: 1, MXN: 5 } })).toBeNull();
    expect(readRatesAnswer({ ...ECB, as_of: 'ayer' })).toBeNull();
    expect(readRatesAnswer({ ...ECB, rates: { USD: 5_731_000, JPY: -1 } })).toEqual({ ...ECB, rates: { USD: 5_731_000 } });
    const rate = { base: 'MXN', quote: 'USD', rate_e8: 5_731_000, asOf: '2026-11-30', source: 'ecb' };
    expect(isStaleRate(rate, NOW)).toBe(false);
    expect(isStaleRate(rate, new Date('2026-12-04T12:00:00Z'))).toBe(true);
  });
});
