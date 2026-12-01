/**
 * The buyers' tables. An app that already has them (one that built its buyers before this
 * package) does not run these: it keeps its own migrations and adds what it lacks. The package
 * only needs the columns below (`BUYER_COLUMNS`); an app adds its own beside them (a buyer's
 * profile, favourites, addresses) in its own migrations.
 */
import type { Migration } from '@solobrand/db';

/** The columns this package reads and writes, per table. */
export const BUYER_COLUMNS = {
  buyers: ['id', 'email', 'name', 'phone', 'blocked_at', 'created_at', 'updated_at'],
  buyer_sessions: ['id', 'buyer_id', 'token_hash', 'expires_at', 'created_at', 'updated_at'],
} as const;

export const buyerMigrations: readonly Migration[] = [
  {
    name: '0001_01_02_000001_create_buyers_table',
    up(schema) {
      schema.create('buyers', (t) => {
        t.id();
        t.string('email', 255).unique();
        t.string('name', 120).nullable();
        t.string('phone', 20).nullable();
        t.datetime('blocked_at').nullable();
        t.timestamps();
      });
    },
    down(schema) {
      schema.dropIfExists('buyers');
    },
  },
  {
    name: '0001_01_02_000002_create_buyer_sessions_table',
    up(schema) {
      schema.create('buyer_sessions', (t) => {
        t.id();
        t.foreignId('buyer_id').constrained('buyers').cascadeOnDelete().index();
        t.string('token_hash', 64).unique();
        t.datetime('expires_at');
        t.timestamps();
      });
    },
    down(schema) {
      schema.dropIfExists('buyer_sessions');
    },
  },
];
