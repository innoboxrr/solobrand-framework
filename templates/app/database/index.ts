/**
 * Every migration the app runs, in order: the framework's tables first (auth,
 * the platform's event outbox, the rate limiter), then the app's own (`database/migrations/`, which
 * `sb generate` writes from app.json and `sb make:migration` adds to), then the plugins' (the
 * `_plugin_states` table and each plugin's own, from app/plugins.generated.ts).
 * `sb migrate`, `sb build` and the tests read this list.
 */
import { authMigrations } from '@solobrand/auth';
import type { Migration } from '@solobrand/db';
import { rateLimitMigration } from '@solobrand/http';
import { platformMigrations } from '@solobrand/platform';
import { pluginMigrations } from '../app/plugins.generated.js';
import { migrations } from './migrations/index.js';

export const allMigrations: readonly Migration[] = [...authMigrations, ...platformMigrations, rateLimitMigration, ...migrations, ...pluginMigrations];
