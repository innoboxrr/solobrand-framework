import type { ConfigSection } from '@solobrand/core';
import { appConfig } from './app.js';
import { authConfig } from './auth.js';
import { corsConfig } from './cors.js';
import { databaseConfig } from './database.js';

export { appConfig, authConfig, corsConfig, databaseConfig };

/** Every section in config/, validated together at boot. Add yours here. */
export const configSections: readonly ConfigSection[] = [appConfig, authConfig, corsConfig, databaseConfig];
