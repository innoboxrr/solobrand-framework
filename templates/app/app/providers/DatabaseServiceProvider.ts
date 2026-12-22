/**
 * Binds the app's D1 database (`env.DB`). Lazy: nothing is touched until a
 * request needs it. Files (R2 `env.FILES`, signed with `APP_KEY`) come from
 * `storageProvider()` of @solobrand/storage, registered in bootstrap/app.ts.
 *
 * It also binds the lookup the validation rules `unique:table,column` and
 * `exists:table,column` count rows with (every FormRequest gets it): without
 * it those rules cannot run.
 */
import { AppError, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, d1From, dbTokens } from '@solobrand/db';
import { databaseLookup, validationLookupToken } from '@solobrand/http';
import { databaseConfig } from '../../config/index.js';

export class DatabaseServiceProvider implements ServiceProvider {
  readonly name = 'app.database';

  register(app: Application): void {
    const { binding } = app.config.section(databaseConfig);
    app.singleton(dbTokens.database, () => {
      // Only a D1 comes out of d1From (never the bucket): the environment is not read by a name here.
      const d1 = d1From(app.env, binding);
      if (d1 === null) throw new AppError('internal', 'app.errors.binding_missing', { params: { binding } });
      return createDatabase(d1);
    });
    app.singleton(validationLookupToken, (c) => databaseLookup(c.make(dbTokens.database)));
  }
}
