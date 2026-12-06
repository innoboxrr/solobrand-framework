import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { MAKE_KINDS, makeMakeCommand, planners, wire } from './index.js';
import { camel, isPascal, isSnake, kebab, plural, snake, timestamp, withSuffix } from './naming.js';

const NOW = new Date(Date.UTC(2026, 10, 28, 9, 5, 7));
const repoTemplate = join(import.meta.dirname, '../../../../../templates/app');

function app(): string {
  const dir = tempDir();
  writeFiles(dir, {
    'database/index.ts': readFileSync(join(repoTemplate, 'database/index.ts'), 'utf8'),
    'bootstrap/app.ts': readFileSync(join(repoTemplate, 'bootstrap/app.ts'), 'utf8'),
    'app/http/middleware/index.ts': readFileSync(join(repoTemplate, 'app/http/middleware/index.ts'), 'utf8'),
  });
  return dir;
}

const make = (kind: string) => makeMakeCommand(kind, { now: () => NOW });

describe('sb make:*', () => {
  it.each([
    ['model', 'Flight', 'app/models/Flight.ts', 'export class Flight extends Model<FlightAttrs>'],
    ['request', 'StoreFlightRequest', 'app/http/requests/StoreFlightRequest.ts', 'export class StoreFlightRequest extends FormRequest'],
    ['policy', 'Flight', 'app/policies/FlightPolicy.ts', 'export const FlightPolicy: Policy<FlightSubject>'],
    ['migration', 'create_flights', 'database/migrations/2026_11_28_090507_create_flights.ts', "schema.create('flights'"],
    ['provider', 'Billing', 'app/providers/BillingServiceProvider.ts', "readonly name = 'billing';"],
    ['middleware', 'EnsureAdmin', 'app/http/middleware/ensureAdmin.ts', 'export const ensureAdmin: Middleware'],
    ['test', 'Flight', 'tests/flight.test.ts', "describe('Flight'"],
  ])('make:%s %s writes %s with huecos and the // @a-mano mark', async (kind, name, path, snippet) => {
    const cwd = app();
    const ctx = makeCtx(cwd, [name]);
    expect(await make(kind).run(ctx)).toBe(0);
    const text = readFileSync(join(cwd, path), 'utf8');
    expect(text).toContain(snippet);
    expect(text).toMatch(/^\/\/ @a-mano/);
    expect(text).toContain('// @hueco ');
    expect(text.match(/@hueco /g)?.length).toBe(text.match(/@fin-hueco/g)?.length);
    expect(ctx.out.collected['path']).toBe(path);
  });

  it('is deterministic: same name and clock, same bytes', () => {
    for (const k of MAKE_KINDS) {
      const a = planners[k]?.('Flight', NOW);
      const b = planners[k]?.('Flight', NOW);
      expect(a?.contents).toBe(b?.contents);
    }
  });

  it('refuses to overwrite unless --force', async () => {
    const cwd = app();
    writeFiles(cwd, { 'app/models/Flight.ts': 'mine' });
    const ctx = makeCtx(cwd, ['Flight']);
    expect(await make('model').run(ctx)).toBe(1);
    expect(readFileSync(join(cwd, 'app/models/Flight.ts'), 'utf8')).toBe('mine');
    expect(await make('model').run(makeCtx(cwd, ['Flight'], { force: true }))).toBe(0);
    expect(readFileSync(join(cwd, 'app/models/Flight.ts'), 'utf8')).toContain('class Flight');
  });

  it('security: a name is an identifier, never a path (exit 2, nothing written)', async () => {
    const cwd = app();
    for (const k of MAKE_KINDS) {
      for (const bad of ['../Evil', 'Foo/Bar', 'Foo Bar', '..', '', 'A-B', '/Abs', 'Ab\0c', 'A'.repeat(90)]) {
        expect(await make(k).run(makeCtx(cwd, bad === '' ? [] : [bad]))).toBe(2);
      }
    }
    expect(await make('model').run(makeCtx(cwd, ['flight']))).toBe(2);
    expect(existsSync(join(cwd, '..', 'Evil.ts'))).toBe(false);
  });

  it('make:migration wires the migration into database/index.ts (once)', async () => {
    const cwd = app();
    expect(await make('migration').run(makeCtx(cwd, ['CreateFlights']))).toBe(0);
    const text = readFileSync(join(cwd, 'database/index.ts'), 'utf8');
    expect(text).toContain("import createFlights from './migrations/2026_11_28_090507_create_flights.js';");
    expect(text).toContain('[...authMigrations, ...platformMigrations, rateLimitMigration, ...migrations, ...pluginMigrations, createFlights]');
    expect(await make('migration').run(makeCtx(cwd, ['create_flights'], { force: true }))).toBe(0);
    expect(readFileSync(join(cwd, 'database/index.ts'), 'utf8')).toBe(text);
  });

  it('migration shapes: create, alter, anything else', () => {
    expect(planners['migration']?.('add_notes_to_flights', NOW)?.contents).toContain("schema.table('flights'");
    const other = planners['migration']?.('backfill_prices', NOW)?.contents ?? '';
    expect(other).toContain('// @hueco up');
    expect(other).toContain("name: '2026_11_28_090507_backfill_prices'");
    expect(planners['migration']?.('create_flights_table', NOW)?.contents).toContain("schema.dropIfExists('flights')");
  });

  it('make:provider and make:middleware register themselves', async () => {
    const cwd = app();
    expect(await make('provider').run(makeCtx(cwd, ['BillingServiceProvider']))).toBe(0);
    const boot = readFileSync(join(cwd, 'bootstrap/app.ts'), 'utf8');
    expect(boot).toContain("import { BillingServiceProvider } from '../app/providers/BillingServiceProvider.js';");
    expect(boot).toMatch(/new AppServiceProvider\(\),\n {4}new BillingServiceProvider\(\),\n {2}\];/);
    expect(await make('middleware').run(makeCtx(cwd, ['EnsureAdmin']))).toBe(0);
    const mw = readFileSync(join(cwd, 'app/http/middleware/index.ts'), 'utf8');
    expect(mw).toContain("import { ensureAdmin } from './ensureAdmin.js';");
    expect(mw).toContain("  'ensure-admin': ensureAdmin,\n};");
  });

  it('without the list to join, prints the next step instead', async () => {
    const cwd = tempDir();
    const ctx = makeCtx(cwd, ['Billing']);
    expect(await make('provider').run(ctx)).toBe(0);
    expect(ctx.text()).toContain('new BillingServiceProvider()');
    expect(ctx.out.collected['wired']).toBeNull();
  });

  it('wire(): empty arrays, missing anchors, already present', () => {
    const w = { file: 'x', importLine: "import a from './a.js';", anchor: /(export const allMigrations[^=]*=\s*\[[^\]]*?)(\s*\];)/, insert: ', a', present: './a.js' };
    expect(wire("import x from 'x';\nexport const allMigrations = [];\n", w)).toBe("import x from 'x';\nimport a from './a.js';\nexport const allMigrations = [a];\n");
    expect(wire('nothing here', w)).toBeNull();
    expect(wire("import a from './a.js';", w)).toBe("import a from './a.js';");
    expect(wire('export const allMigrations = [b];\n', w)).toBe("import a from './a.js';\nexport const allMigrations = [b, a];\n");
    expect(() => makeMakeCommand('nope')).toThrow();
  });

  it('naming helpers', () => {
    expect(snake('FlightTicket')).toBe('flight_ticket');
    expect(snake('HTTPRequest')).toBe('http_request');
    expect(kebab('EnsureAdmin')).toBe('ensure-admin');
    expect(camel('EnsureAdmin')).toBe('ensureAdmin');
    expect(camel('create_flights')).toBe('createFlights');
    expect(camel('flights')).toBe('flights');
    expect(plural('category')).toBe('categories');
    expect(plural('day')).toBe('days');
    expect(plural('box')).toBe('boxes');
    expect(plural('flight')).toBe('flights');
    expect(withSuffix('Policy', 'Policy')).toBe('PolicyPolicy');
    expect(withSuffix('FlightPolicy', 'Policy')).toBe('FlightPolicy');
    expect(isPascal('Flight2')).toBe(true);
    expect(isSnake('a_b2')).toBe(true);
    expect(isSnake('a__b')).toBe(false);
    expect(timestamp(NOW)).toBe('2026_11_28_090507');
  });
});
