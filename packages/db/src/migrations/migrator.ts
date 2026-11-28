import { AppError } from '@solobrand/core';
import type { Database, Migration, MigrationStatus, Migrator, Primitive } from '../contracts.js';
import { createSchema } from '../schema/schema.js';
import { SchemaState, type TableState } from '../schema/state.js';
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

interface Planned {
  readonly migration: Migration;
  readonly sql: string[];
  /** Tables the migration rebuilds (checked against the live database first). */
  readonly rebuilds: readonly string[];
  /** The replayed state before the migration. */
  readonly before: SchemaState;
}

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

  /**
   * Ledger rows whose migration left the code make the replayed state wrong (their tables and columns
   * are missing from it), and a rebuild planned on that state drops live columns: refuse (AUD-02).
   */
  function assertNoOrphans(rows: readonly LedgerRow[]): void {
    const orphan = rows.find((r) => !byName.has(r.name));
    if (orphan) throw new AppError('invalid_state', 'db.migrations.orphaned', { params: { name: orphan.name } });
  }

  /** Plans every pending migration: name, its DDL, the tables it rebuilds and the state before it. */
  function plan(rows: readonly LedgerRow[]): Planned[] {
    const applied = new Set(rows.map((r) => r.name));
    let state = replay(rows);
    const out: Planned[] = [];
    for (const m of sorted) {
      if (applied.has(m.name)) continue;
      const before = state.clone();
      const schema = createSchema(state.clone());
      m.up(schema);
      out.push({ migration: m, sql: schema.toSql(), rebuilds: schema.rebuilds, before });
      state = schema.state;
    }
    return out;
  }

  /**
   * Before a rebuild, the live table must be the one the replayed state describes (AUD-02): same
   * columns (a rebuild copies only the known ones; any other is dropped with its data), and no live
   * child with ON DELETE CASCADE / SET NULL / SET DEFAULT (DROP TABLE would fire it). Refuse on drift.
   */
  async function assertNoDrift(rebuilds: readonly string[], before: SchemaState): Promise<void> {
    for (const table of rebuilds) {
      const expected: TableState | undefined = before.get(table);
      const live = (await db.select<{ name: string }>('SELECT name FROM pragma_table_info(?)', [table])).map((r) => String(r.name));
      const known = (expected?.columns ?? []).map((c) => c.name);
      const same = live.length === known.length && known.every((c) => live.includes(c));
      if (!same) {
        const extra = live.filter((c) => !known.includes(c));
        const missing = known.filter((c) => !live.includes(c));
        throw new AppError('invalid_state', 'db.migrations.schema_drift', {
          params: { table, extra: extra.join(', ') || '-', missing: missing.join(', ') || '-' },
        });
      }
      const children = await db.select<{ child: string; on_delete: string }>(
        `SELECT m.name AS child, f.on_delete AS on_delete FROM sqlite_master AS m, pragma_foreign_key_list(m.name) AS f ` +
          `WHERE m.type = 'table' AND m.name <> ? AND f."table" = ? COLLATE NOCASE`,
        [table, table],
      );
      for (const c of children) {
        const action = String(c.on_delete).toUpperCase();
        if (action === 'CASCADE' || action === 'SET NULL' || action === 'SET DEFAULT') {
          throw new AppError('invalid_state', 'db.schema.rebuild_would_cascade', { params: { table, child: String(c.child), action } });
        }
      }
    }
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
      const rows = await ledger();
      assertNoOrphans(rows); // the deploy rehearses with pending(): fail there, before migrate()
      return plan(rows).map((p) => ({ name: p.migration.name, sql: p.sql }));
    },

    async migrate(): Promise<string[]> {
      await db.execute(LEDGER_DDL);
      const rows = await ledger();
      assertNoOrphans(rows);
      const steps = plan(rows);
      if (steps.length === 0) return [];
      const batch = rows.reduce((max, r) => Math.max(max, Number(r.batch)), 0) + 1;
      const done: string[] = [];
      for (const { migration, sql, rebuilds, before } of steps) {
        // Checked right before each batch: earlier steps of this run are live by now.
        await assertNoDrift(rebuilds, before);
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
        const before = replay(upTo);
        const schema = createSchema(before.clone());
        migration.down(schema);
        await assertNoDrift(schema.rebuilds, before);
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
