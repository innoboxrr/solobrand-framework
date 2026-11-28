/**
 * Like Laravel's `bootstrap/app.php`: builds the application with its
 * configuration and service providers. Add your own providers to the list.
 *
 * Every section in `config/` is validated once, at boot: a bad value stops
 * the app naming its path (`app.url`), never halfway through a request.
 */
import { authProvider } from '@solobrand/auth';
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { storageProvider } from '@solobrand/storage';
import { AppServiceProvider } from '../app/providers/AppServiceProvider.js';
import { AuthServiceProvider } from '../app/providers/AuthServiceProvider.js';
import { DatabaseServiceProvider } from '../app/providers/DatabaseServiceProvider.js';
import { appConfig, configSections, databaseConfig } from '../config/index.js';
import { messages } from '../lang/index.js';

/** The R2 binding name, from config/database.ts. */
const FILES = databaseConfig.schema.parse(databaseConfig.defaults({})).files;

/** The service providers, in order. `register()` binds, `boot()` uses. `sb make:provider` adds to this list. */
export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(),
    // Files on the app's R2 bucket; URLs signed with APP_KEY (random bytes only, SEC-012).
    storageProvider({ binding: FILES }),
    // Reads `config/auth.ts` (the `auth` section).
    authProvider(),
    new AuthServiceProvider(),
    new AppServiceProvider(),
  ];
}

export function createApp(env: Readonly<Record<string, unknown>>): Application {
  const app = createApplication({ env, sections: configSections, messages, locale: appConfig.schema.parse(appConfig.defaults(env)).locale, providers: providers() });
  // Validate every section now (the kernel reads some before the first request).
  for (const section of configSections) app.config.section(section);
  return app;
}
