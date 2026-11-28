/**
 * Binds the app's D1 database (`env.DB`) and its R2 bucket (`env.FILES`).
 * Both are lazy: nothing is touched until a request needs it.
 */
import { AppError, type Application, type ServiceProvider } from '@solobrand/core';
import { createDatabase, dbTokens } from '@solobrand/db';
import { createStorage, storageToken } from '@solobrand/storage';
import { databaseConfig } from '../../config/index.js';
import { isStrongAppKey } from '../support/appKey.js';

function isD1(value: unknown): value is D1Database {
  return typeof value === 'object' && value !== null && typeof (value as { prepare?: unknown }).prepare === 'function';
}

function isR2(value: unknown): value is R2Bucket {
  return typeof value === 'object' && value !== null && typeof (value as { put?: unknown }).put === 'function' && typeof (value as { head?: unknown }).head === 'function';
}

export class DatabaseServiceProvider implements ServiceProvider {
  readonly name = 'app.database';

  register(app: Application): void {
    const { binding, files } = app.config.section(databaseConfig);

    app.singleton(dbTokens.database, () => {
      const d1 = app.env[binding];
      if (!isD1(d1)) throw new AppError('internal', 'app.errors.binding_missing', { params: { binding } });
      return createDatabase(d1);
    });

    app.singleton(storageToken, () => {
      const bucket = app.env[files];
      if (!isR2(bucket)) throw new AppError('internal', 'app.errors.binding_missing', { params: { binding: files } });
      const secret = app.env['APP_KEY'];
      // Random bytes only: a short key, a sentence or the example's placeholder is refused (SEC-012).
      if (!isStrongAppKey(secret)) throw new AppError('internal', 'app.errors.app_key_missing');
      return createStorage(bucket, secret);
    });
  }
}
