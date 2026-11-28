/**
 * Like Laravel's `config/database.php` and `config/filesystems.php`. Each
 * app has exactly one D1 database and one R2 bucket; these are the names of
 * their bindings in `wrangler.jsonc` (SoloBrand creates them on deploy).
 */
import { defineConfig } from '@solobrand/core';
import { z } from 'zod';

const binding = z.string().regex(/^[A-Z][A-Z0-9_]*$/);

const schema = z.object({
  /** The D1 binding. */
  binding,
  /** The R2 binding for uploaded files. */
  files: binding,
});

export type DatabaseConfig = z.output<typeof schema>;

export const databaseConfig = defineConfig('database', schema, { binding: 'DB', files: 'FILES' });
