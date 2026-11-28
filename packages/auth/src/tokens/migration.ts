import type { Migration } from '@solobrand/db';

export const API_TOKENS_TABLE = 'api_tokens';

/**
 * `api_tokens`: only the SHA-256 of a token's secret is stored, never the token.
 * Runs after the `users` migration (accounts sub-front), which it references.
 */
export const createApiTokensTable: Migration = {
  name: '0001_01_01_000003_create_api_tokens_table',
  up(schema) {
    schema.create(API_TOKENS_TABLE, (t) => {
      t.id();
      t.foreignId('user_id').constrained('users').cascadeOnDelete().index();
      t.string('name', 100);
      t.string('token_hash', 64).unique();
      t.json('scopes');
      t.datetime('last_used_at').nullable();
      t.datetime('expires_at').nullable();
      t.datetime('revoked_at').nullable();
      t.datetime('created_at');
    });
  },
  down(schema) {
    schema.dropIfExists(API_TOKENS_TABLE);
  },
};
