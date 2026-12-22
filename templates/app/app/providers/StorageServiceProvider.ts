/**
 * Files on the app's R2 bucket: `storageProvider()` of @solobrand/storage,
 * plus the template's stricter APP_KEY rule (SEC-012). Storage itself refuses
 * short, repeated and `change-me` keys; the template also refuses anything that
 * is not 32 random bytes (a sentence like `your-app-key-goes-here…` included),
 * with `app.errors.app_key_missing`, the first time files are used.
 *
 * `storage.public` of app.json (0.2.9): the key prefixes served to anyone. `servePublic` answers
 * 404 for any other key; `sb new` starts with none (nothing in the bucket is public).
 */
import { AppError, type Application, type Factory, type ServiceProvider, type Token } from '@solobrand/core';
import { storageProvider, storageToken } from '@solobrand/storage';
import { databaseConfig } from '../../config/index.js';
import { isStrongAppKey } from '../support/appKey.js';
import spec from '../../app.json';

/** app.json `storage.public`; absent only in an app that has not declared it yet. */
const publicPrefixes = (spec as { readonly storage?: { readonly public?: readonly string[] } }).storage?.public;

export function appStorageProvider(): ServiceProvider {
  const inner = storageProvider({ binding: databaseConfig.schema.parse(databaseConfig.defaults({})).files, ...(publicPrefixes === undefined ? {} : { public: publicPrefixes }) });
  return {
    name: inner.name,
    register(app: Application) {
      // The same app, except that the storage binding checks APP_KEY first.
      const guarded: Application = Object.create(app, {
        singleton: {
          value: <T>(token: Token<T>, factory: Factory<T>): void => {
            app.singleton(token, (c) => {
              if (token === storageToken && !isStrongAppKey(app.env['APP_KEY'])) throw new AppError('internal', 'app.errors.app_key_missing');
              return factory(c);
            });
          },
        },
      }) as Application;
      return inner.register(guarded);
    },
  };
}
