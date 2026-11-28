/**
 * Binds the app's D1 database (`env.DB`). Lazy: nothing is touched until a
 * request needs it. Files (R2 `env.FILES`, signed with `APP_KEY`) come from
 * `storageProvider()` of @solobrand/storage, registered in bootstrap/app.ts.
 */
import { AppError, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { databaseConfig } from '../../config/index.js';

function isD1(value: unknown): value is D1Database {
  return typeof value === 'object' && value !== null && typeof (value as { prepare?: unknown }).prepare === 'function';
}

export class DatabaseServiceProvider implements ServiceProvider {
  readonly name = 'app.database';

  register(app: Application): void {
    const { binding } = app.config.section(databaseConfig);
    app.singleton(dbTokens.database, () => {
      const d1 = app.env[binding];
      if (!isD1(d1)) throw new AppError('internal', 'app.errors.binding_missing', { params: { binding } });
      return createDatabase(d1);
    });
  }
}
