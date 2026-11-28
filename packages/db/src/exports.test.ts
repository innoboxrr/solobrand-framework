import { describe, expect, it } from 'vitest';
import * as db from './index.js';
import { createMigrator } from './migrations/index.js';
import { createSchema } from './schema/index.js';

describe('@solobrand/db index', () => {
  it('re-exports the real schema builder and migrator, not stubs', () => {
    expect(db.createMigrator).toBe(createMigrator);
    expect(db.createSchema).toBe(createSchema);
    const schema = db.createSchema();
    schema.create('t', (t) => t.id());
    expect(schema.toSql()).toEqual(['CREATE TABLE "t" (\n  "id" INTEGER PRIMARY KEY AUTOINCREMENT\n)']);
    expect(db.migrationName(new Date('2026-11-28T00:00:00Z'), 'x')).toBe('2026_11_28_000000_x');
    expect(db.LEDGER_TABLE).toBe('_migrations');
  });

  it('keeps the query builder quoteIdentifier (accepts table.column)', () => {
    expect(db.quoteIdentifier('users.id')).toBe('"users"."id"');
  });
});
