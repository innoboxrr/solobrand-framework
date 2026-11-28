import type { Migration } from '@solobrand/db';
import {
  addAuthVersionColumns,
  createAuthAttemptsTable,
  createEmailVerificationsTable,
  createPasswordResetsTable,
  createUsersTable,
} from '../accounts/migrations.js';
import { createSessionsTable } from '../sessions/index.js';
import { createApiTokensTable } from '../tokens/index.js';

/** Every auth migration, `users` first (the rest reference it), ordered by name. */
export const authMigrations: readonly Migration[] = [
  createUsersTable,
  createApiTokensTable,
  createEmailVerificationsTable,
  createPasswordResetsTable,
  createAuthAttemptsTable,
  createSessionsTable,
  addAuthVersionColumns,
].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
