import type { Migration } from '@solobrand/db';

/**
 * The account tables. `users` runs first (every other auth table references it);
 * the sessions and api_tokens sub-fronts own theirs, and `authMigrations`
 * (provider) lists them all in order.
 */
export const createUsersTable: Migration = {
  name: '0001_01_01_000000_create_users_table',
  up(schema) {
    schema.create('users', (t) => {
      t.id();
      t.string('email', 255).unique();
      t.string('name', 255).nullable();
      t.string('password_hash', 255);
      t.datetime('email_verified_at').nullable();
      t.timestamps();
    });
  },
  down(schema) {
    schema.dropIfExists('users');
  },
};

/** Verification links: only the SHA-256 of the token is stored; single use via used_at. */
export const createEmailVerificationsTable: Migration = {
  name: '0001_01_01_000004_create_email_verifications_table',
  up(schema) {
    schema.create('email_verifications', (t) => {
      t.string('token_hash', 64).unique();
      t.foreignId('user_id').constrained('users').cascadeOnDelete().index();
      t.datetime('expires_at');
      t.datetime('used_at').nullable();
      t.datetime('created_at');
    });
  },
  down(schema) {
    schema.dropIfExists('email_verifications');
  },
};

/** Reset links: same shape as verifications. */
export const createPasswordResetsTable: Migration = {
  name: '0001_01_01_000005_create_password_resets_table',
  up(schema) {
    schema.create('password_resets', (t) => {
      t.string('token_hash', 64).unique();
      t.foreignId('user_id').constrained('users').cascadeOnDelete().index();
      t.datetime('expires_at');
      t.datetime('used_at').nullable();
      t.datetime('created_at');
    });
  },
  down(schema) {
    schema.dropIfExists('password_resets');
  },
};

/** Throttle windows. `key` is a SHA-256 digest: no e-mail or IP is stored. */
export const createAuthAttemptsTable: Migration = {
  name: '0001_01_01_000006_create_auth_attempts_table',
  up(schema) {
    schema.create('auth_attempts', (t) => {
      t.string('key', 64).unique();
      t.integer('attempts').default(0);
      t.datetime('reset_at');
    });
  },
  down(schema) {
    schema.dropIfExists('auth_attempts');
  },
};

export const accountMigrations: readonly Migration[] = [
  createUsersTable,
  createEmailVerificationsTable,
  createPasswordResetsTable,
  createAuthAttemptsTable,
];

/**
 * AUD-23: the credential version. `users.auth_version` goes up with every new
 * password (same batch as the hash); a session carries the version its login
 * verified and dies when they differ. A NEW migration, after `sessions`:
 * applied ones are never edited.
 */
export const addAuthVersionColumns: Migration = {
  name: '2026_11_28_000003_add_auth_version_to_users_and_sessions',
  up(schema) {
    schema.table('users', (t) => {
      t.integer('auth_version').default(0);
    });
    schema.table('sessions', (t) => {
      t.integer('auth_version').default(0);
    });
  },
  down(schema) {
    schema.table('sessions', (t) => t.dropColumn('auth_version'));
    schema.table('users', (t) => t.dropColumn('auth_version'));
  },
};
