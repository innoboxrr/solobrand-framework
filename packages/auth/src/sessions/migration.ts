import type { Migration } from '@solobrand/db';

/**
 * The `sessions` table. `id_hash` and `csrf_hash` are SHA-256 hex of the
 * secrets; the secrets themselves are never stored.
 */
export const createSessionsTable: Migration = {
  name: '2026_11_28_000002_create_sessions_table',
  up(schema) {
    schema.create('sessions', (t) => {
      t.string('id_hash', 64).unique();
      t.foreignId('user_id').constrained('users').cascadeOnDelete();
      t.string('csrf_hash', 64);
      t.datetime('last_seen_at');
      t.datetime('expires_at').index();
      t.string('ip', 45).nullable();
      t.string('user_agent', 512).nullable();
      t.datetime('created_at');
      t.index(['user_id']);
    });
  },
  down(schema) {
    schema.dropIfExists('sessions');
  },
};
