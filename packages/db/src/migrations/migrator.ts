import { AppError } from '@solobrand/core';
import type { Database, Migration, MigrationStatus, Migrator, Primitive } from '../contracts.js';
import { createSchema } from '../schema/schema.js';
import { SchemaState } from '../schema/state.js';
import { sortMigrations } from './names.js';

export const LEDGER_TABLE = '_migrations';

const LEDGER_DDL =
  `CREATE TABLE IF NOT EXISTS "${LEDGER_TABLE}" (` +
  '"id" INTEGER PRIMARY KEY AUTOINCREMENT, ' +
  '"name" TEXT NOT NULL UNIQUE, ' +
  '"batch" INTEGER NOT NULL, ' +
  '"applied_at" TEXT NOT NULL)';

interface LedgerRow {
  readonly [key: string]: unknown;
  readonly name: string;
  readonly batch: number;
  readonly applied_at: string;
}

export interface MigratorOptions {
  /** For applied_at; defaults to the system clock. */
  readonly now?: () => Date;
}

type Statement = { sql: string; params?: readonly Primitive[] };

function failed(name: string, cause: unknown): AppError {
  const e = new AppError('internal', 'db.migrations.failed', { params: { name } });
  e.cause = cause;
  return e;
}

/**
 * The migrator over the `Database` contract (D1 in production).
 *
 * - `_migrations` is the ledger: name, batch, applied_at.
 * - Each migration runs as ONE `db.batch` together with its ledger row, so it
 *   is applied whole or not at all (DDL is transactional in SQLite).
 * - `rollback(steps)` undoes the last `steps` batches, newest first, each
 *   migration's `down()` + ledger delete in one batch.
 * - The schema builder gets the state of the database rebuilt by replaying
 *   the applied migrations' `up()` (pure, nothing runs), so a `table()`
 *   alteration can rebuild a table when SQLite's ALTER cannot.
 */
export function createMigrator(db: Database, migrations: readonly Migration[], options: MigratorOptions = {}): Migrator {
  const sorted = sortMigrations(migrations);
  const byName = new Map(sorted.map((m) => [m.name, m]));
  const now = options.now ?? (() => new Date());

  async function ledgerExists(): Promise<boolean> {
    const row = await db.first(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, [LEDGER_TABLE]);
    return row !== null;
  }

  /** Applied rows in the order they were applied. Read-only: no ledger → nothing applied. */
  async function ledger(): Promise<LedgerRow[]> {
    if (!(await ledgerExists())) return [];
    return db.select<LedgerRow>(`SELECT name, batch, applied_at FROM "${LEDGER_TABLE}" ORDER BY batch ASC, id ASC`);
  }

  /** The schema state after replaying the given applied migrations (those still in the code). */
  function replay(rows: readonly LedgerRow[]): SchemaState {
    const schema = createSchema(new SchemaState());
    for (const r of rows) byName.get(r.name)?.up(schema);
    return schema.state;
  }

  /** Plans every pending migration: name, its DDL, and the state after it. */
  function plan(rows: readonly LedgerRow[]): { migration: Migration; sql: string[] }[] {
    const applied = new Set(rows.map((r) => r.name));
    let state = replay(rows);
    const out: { migration: Migration; sql: string[] }[] = [];
    for (const m of sorted) {
      if (applied.has(m.name)) continue;
      const schema = createSchema(state.clone());
      m.up(schema);
      out.push({ migration: m, sql: schema.toSql() });
      state = schema.state;
    }
    return out;
  }

  return {
    async status(): Promise<MigrationStatus[]> {
      const rows = await ledger();
      const at = new Map(rows.map((r) => [r.name, r.applied_at]));
      const known: MigrationStatus[] = sorted.map((m) => ({
        name: m.name,
        applied: at.has(m.name),
        appliedAt: at.get(m.name) ?? null,
      }));
      // Applied but gone from the code: still shown, the deploy must see it.
      const orphans: MigrationStatus[] = rows
        .filter((r) => !byName.has(r.name))
        .map((r) => ({ name: r.name, applied: true, appliedAt: r.applied_at }));
      return [...known, ...orphans];
    },

    async pending(): Promise<{ name: string; sql: string[] }[]> {
      return plan(await ledger()).map((p) => ({ name: p.migration.name, sql: p.sql }));
    },

    async migrate(): Promise<string[]> {
      await db.execute(LEDGER_DDL);
      const rows = await ledger();
      const steps = plan(rows);
      if (steps.length === 0) return [];
      const batch = rows.reduce((max, r) => Math.max(max, Number(r.batch)), 0) + 1;
      const done: string[] = [];
      for (const { migration, sql } of steps) {
        const statements: Statement[] = [
          ...sql.map((s) => ({ sql: s })),
          {
            sql: `INSERT INTO "${LEDGER_TABLE}" (name, batch, applied_at) VALUES (?, ?, ?)`,
            params: [migration.name, batch, now().toISOString()],
          },
        ];
        try {
          await db.batch(statements);
        } catch (cause) {
          throw failed(migration.name, cause);
        }
        done.push(migration.name);
      }
      return done;
    },

    async rollback(steps = 1): Promise<string[]> {
      if (!Number.isInteger(steps) || steps < 1) throw new AppError('invalid_state', 'db.migrations.invalid_steps');
      await db.execute(LEDGER_DDL);
      const rows = await ledger();
      const batches = [...new Set(rows.map((r) => Number(r.batch)))].sort((a, b) => b - a).slice(0, steps);
      const targets = rows.filter((r) => batches.includes(Number(r.batch))).reverse();
      // Refuse before touching anything if a migration to undo is gone from the code.
      for (const t of targets) {
        if (!byName.has(t.name)) throw new AppError('invalid_state', 'db.migrations.missing_for_rollback', { params: { name: t.name } });
      }
      const done: string[] = [];
      for (const t of targets) {
        const migration = byName.get(t.name);
        if (!migration) continue; // checked above
        const upTo = rows.slice(0, rows.indexOf(t) + 1);
        const schema = createSchema(replay(upTo));
        migration.down(schema);
        const statements: Statement[] = [
          ...schema.toSql().map((s) => ({ sql: s })),
          { sql: `DELETE FROM "${LEDGER_TABLE}" WHERE name = ?`, params: [t.name] },
        ];
        try {
          await db.batch(statements);
        } catch (cause) {
          throw failed(t.name, cause);
        }
        done.push(t.name);
      }
      return done;
    },
  };
}
