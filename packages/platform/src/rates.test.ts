import { DatabaseSync } from 'node:sqlite';
import { convert, err, money, ok, type Result } from '@solobrand/core';
import { createSchema, type Database, type Primitive, type Row } from '@solobrand/db';
import { describe, expect, it } from 'vitest';
import type { PlatformClient } from './index.js';
import { platformMigrations } from './outbox.js';
import { createApplication } from '@solobrand/core';
import { platformToken } from './index.js';
import { currenciesView, currencySourceToken, refreshExchangeRatesOf } from './provider.js';
import { RATES_MAX_AGE_MS, isStaleRate, readAppCurrency, readExchangeRates, readRatesAnswer, refreshExchangeRates } from './rates.js';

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

describe('app.json currency and the cron job (P24-136)', () => {
  it('reads app.json currency: base, display without the base or repeats; anything else is null', () => {
    expect(readAppCurrency({ currency: { base: 'MXN', display: ['USD', 'MXN', 'EUR', 'USD', 'usd', 3] } })).toEqual({ base: 'MXN', display: ['USD', 'EUR'] });
    expect(readAppCurrency({ currency: { base: 'MXN' } })).toEqual({ base: 'MXN', display: [] });
    for (const spec of [{}, null, { currency: 'MXN' }, { currency: { base: 'mxn' } }, { currency: [] }]) expect(readAppCurrency(spec)).toBeNull();
  });

  const LINKED = { SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/', SOLOBRAND_APP_TOKEN: 'sbapp_live_SECRETTOKENVALUE' };
  const appWith = (env: Record<string, unknown>, c: PlatformClient | null) => {
    const app = createApplication({ env, clock: { now: () => NOW } });
    if (c !== null) app.bind(platformToken, () => c);
    return app;
  };

  it('refreshes the base against what the app shows, once linked', async () => {
    const db = sqlite();
    const c = client(() => ok(ECB));
    const r = await refreshExchangeRatesOf(appWith(LINKED, c), db, { base: 'MXN', display: ['USD', 'EUR'] });
    expect(r).toEqual({ status: 'updated', asOf: '2026-11-30' });
    expect(c.calls).toEqual([{ service: 'fx.rates', input: { base: 'MXN', quotes: ['USD', 'EUR'] } }]);
    expect((await readExchangeRates(db)).map((x) => x.quote)).toEqual(['EUR', 'USD']);
  });

  it('skips, never fails, when there is nothing to do or the app is not linked', async () => {
    const c = client(() => ok(ECB));
    expect(await refreshExchangeRatesOf(appWith(LINKED, c), sqlite(), null)).toEqual({ status: 'skipped', reason: 'no_currency' });
    expect(await refreshExchangeRatesOf(appWith(LINKED, c), sqlite(), { base: 'MXN', display: [] })).toEqual({ status: 'skipped', reason: 'no_display' });
    expect(await refreshExchangeRatesOf(appWith(LINKED, c), null, { base: 'MXN', display: ['USD'] })).toEqual({ status: 'skipped', reason: 'no_database' });
    expect(await refreshExchangeRatesOf(appWith({}, c), sqlite(), { base: 'MXN', display: ['USD'] })).toEqual({ status: 'skipped', reason: 'not_linked' });
    expect(await refreshExchangeRatesOf(appWith(LINKED, null), sqlite(), { base: 'MXN', display: ['USD'] })).toEqual({ status: 'skipped', reason: 'not_linked' });
    expect(c.calls).toEqual([]);
  });

  it('a failure keeps the last rates and is logged, not thrown', async () => {
    const r = await refreshExchangeRatesOf(appWith(LINKED, client(() => err({ code: 'unavailable', messageKey: 'platform.unavailable' } as never))), sqlite(), { base: 'MXN', display: ['USD'] });
    expect(r.status).toBe('failed');
  });
});

describe('currencies that change at runtime (currencySourceToken, currenciesView)', () => {
  const LINKED = { SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/', SOLOBRAND_APP_TOKEN: 'sbapp_live_SECRETTOKENVALUE' };
  const appWith = (c: PlatformClient, source?: () => Promise<{ base: 'MXN'; display: ('USD' | 'EUR' | 'MXN')[] } | null>) => {
    const app = createApplication({ env: LINKED, clock: { now: () => NOW } });
    app.bind(platformToken, () => c);
    if (source !== undefined) app.instance(currencySourceToken, source);
    return app;
  };

  it('the cron asks the bound source before app.json, and the base never counts as shown', async () => {
    const c = client(() => ok(ECB));
    const app = appWith(c, async () => ({ base: 'MXN', display: ['EUR', 'MXN'] }));
    expect((await refreshExchangeRatesOf(app, sqlite(), { base: 'MXN', display: ['USD'] })).status).toBe('updated');
    expect(c.calls).toEqual([{ service: 'fx.rates', input: { base: 'MXN', quotes: ['EUR'] } }]);
    const none = appWith(client(() => ok(ECB)), async () => null);
    expect(await refreshExchangeRatesOf(none, sqlite(), { base: 'MXN', display: ['USD'] })).toEqual({ status: 'skipped', reason: 'no_currency' });
  });

  it('the public view answers the stored pairs and refreshes in the background when they are old', async () => {
    const db = sqlite();
    const c = client(() => ok(ECB));
    const app = appWith(c, async () => ({ base: 'MXN', display: ['USD'] }));
    const waited: Promise<unknown>[] = [];
    const first = await currenciesView({ container: app, app, execution: { waitUntil: (p) => void waited.push(p) } }, db, null);
    expect(first).toEqual({ base: 'MXN', display: ['USD'], rates: [] });
    await Promise.all(waited);
    expect(c.calls).toHaveLength(1);
    const second = await currenciesView({ container: app, app }, db, null);
    expect(second?.rates.map((r) => [r.base, r.quote, r.stale])).toEqual([['MXN', 'USD', false]]);
    expect(c.calls).toHaveLength(1);
  });

  it('precedence: the host part, then the bound token, then app.json; a bad base is null', async () => {
    const c = client(() => ok(ECB));
    const app = appWith(c, async () => ({ base: 'MXN', display: ['EUR'] }));
    const host = async () => ({ base: 'MXN', display: ['USD', 'usd', 'MXN'] });
    expect((await refreshExchangeRatesOf(app, sqlite(), { base: 'MXN', display: ['EUR'] }, host)).status).toBe('updated');
    expect(c.calls[0]?.input).toEqual({ base: 'MXN', quotes: ['USD'] });
    expect(await refreshExchangeRatesOf(app, sqlite(), null, async () => ({ base: 'peso', display: ['USD'] }))).toEqual({ status: 'skipped', reason: 'no_currency' });
  });

  it('nothing to show is null; a failed refresh keeps the answer', async () => {
    const app = appWith(client(() => ok(ECB)), async () => null);
    expect(await currenciesView({ container: app, app }, sqlite(), null)).toBeNull();
    const failing = appWith(client(() => err({ code: 'unavailable', messageKey: 'platform.unavailable' } as never)), async () => ({ base: 'MXN', display: ['USD'] }));
    expect(await currenciesView({ container: failing, app: failing }, sqlite(), null)).toEqual({ base: 'MXN', display: ['USD'], rates: [] });
  });
});

describe('the cron job on a fresh app (bindings only exist after boot)', () => {
  it('boots the app, then resolves the database and the client its providers bind', async () => {
    const db = sqlite();
    const c = client(() => ok(ECB));
    const DB = { id: 'db' } as const;
    const app = createApplication({
      env: { SOLOBRAND_SERVICES_URL: 'https://api.solobrand.test/v1/services/', SOLOBRAND_APP_TOKEN: 'sbapp_live_SECRETTOKENVALUE' },
      clock: { now: () => NOW },
      providers: [{ name: 'test.bindings', register: (a) => { a.instance(platformToken, c); a.instance(DB as never, db); } }],
    });
    expect(app.has(platformToken)).toBe(false);
    const r = await refreshExchangeRatesOf(app, () => (app.has(DB as never) ? (app.make(DB as never) as typeof db) : null), { base: 'MXN', display: ['USD'] });
    expect(r).toEqual({ status: 'updated', asOf: '2026-11-30' });
  });
});
