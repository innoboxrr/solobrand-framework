/**
 * Like Laravel's `bootstrap/app.php`: builds the application with its
 * configuration and service providers. Add your own providers to the list.
 *
 * Every section in `config/` is validated once, at boot: a bad value stops
 * the app naming its path (`app.url`), never halfway through a request.
 */
import { automationsProvider } from '@solobrand/actions/automations';
import { authProvider } from '@solobrand/auth';
import { createApplication, type Application, type ServiceProvider } from '@solobrand/core';
import { dbTokens } from '@solobrand/db';
import { clientErrorsProvider } from '@solobrand/http';
import { databaseOutbox, platformProvider } from '@solobrand/platform';
import { pluginsProvider } from '@solobrand/plugins';
import { platformLinkedServices } from '@solobrand/plugins/services';
import spec from '../app.json';
import { actions } from '../app/actions.generated.js';
import { isManager } from '../app/providers/AuthServiceProvider.js';
import { plugins } from '../app/plugins.generated.js';
import { AppServiceProvider } from '../app/providers/AppServiceProvider.js';
import { AuthServiceProvider } from '../app/providers/AuthServiceProvider.js';
import { DatabaseServiceProvider } from '../app/providers/DatabaseServiceProvider.js';
import { appStorageProvider } from '../app/providers/StorageServiceProvider.js';
import { appConfig, configSections } from '../config/index.js';
import { messages } from '../lang/index.js';

/** The service providers, in order. `register()` binds, `boot()` uses. `sb make:provider` adds to this list. */
export function providers(): ServiceProvider[] {
  return [
    new DatabaseServiceProvider(),
    // Files on the app's R2 bucket (storageProvider()); URLs signed with APP_KEY, random bytes only (SEC-012).
    appStorageProvider(),
    // Reads `config/auth.ts` (the `auth` section).
    authProvider(),
    new AuthServiceProvider(),
    // The SoloBrand platform (CRM events, services, mail). Without SOLOBRAND_* the app still
    // boots: events wait in the outbox (sb_platform_outbox) and the cron delivers them.
    platformProvider({ outbox: (a) => databaseOutbox(a.make(dbTokens.database)) }),
    // Plugins (plugins/<id>, composed by `sb generate`): on and off at runtime; the managers
    // (APP_MANAGERS, AuthServiceProvider) list, activate and configure them under /api/plugins.
    // A plugin whose SoloBrand services are not linked to the app is not turned on (P24-114).
    pluginsProvider({ set: plugins, authorize: isManager, adminMiddleware: ['auth'], linkedServices: platformLinkedServices }),
    // «When this happens, run that action»: made by the same managers on /app/automations, under
    // /api/automations. Alone runs only what an action declares (`autonomy: auto`); the rest waits for a click.
    automationsProvider({ actions: [...actions, ...plugins.actions], models: spec.models, plugins: plugins.plugins, authorize: isManager }),
    // What breaks in the visitor's browser (installErrorReporting in web/src/main.tsx) lands in
    // the app's logs as client.error, and in the agency's Sentry when SENTRY_DSN is set.
    clientErrorsProvider(),
    new AppServiceProvider(),
  ];
}

export function createApp(env: Readonly<Record<string, unknown>>): Application {
  const app = createApplication({ env, sections: configSections, messages, locale: appConfig.schema.parse(appConfig.defaults(env)).locale, providers: providers() });
  // Validate every section now (the kernel reads some before the first request).
  for (const section of configSections) app.config.section(section);
  return app;
}
