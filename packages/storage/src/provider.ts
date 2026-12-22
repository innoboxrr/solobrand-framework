/** `storageProvider()` — binds `storageToken` from `env.FILES` and `env.APP_KEY`. */
import { AppError, type Application, type ServiceProvider } from '@solobrand/core';
import { storageToken } from './index.js';
import { storageMessages } from './messages.js';
import { createStorageWith, isStrongSecret, publicPrefixes, type StorageOptions } from './storage.js';

export interface StorageProviderOptions extends StorageOptions {
  /** R2 binding name (default `FILES`). */
  readonly binding?: string;
  /** Secret binding name (default `APP_KEY`). */
  readonly secretBinding?: string;
}

export function isR2Bucket(value: unknown): value is R2Bucket {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return ['put', 'get', 'head', 'delete', 'list'].every((m) => typeof v[m] === 'function');
}

/** Lazy: the bucket and secret are checked the first time `storageToken` is made. */
export function storageProvider(options: StorageProviderOptions = {}): ServiceProvider {
  const binding = options.binding ?? 'FILES';
  const secretBinding = options.secretBinding ?? 'APP_KEY';
  const { binding: _b, secretBinding: _s, ...storageOptions } = options;
  // A bad public prefix is a boot error, not a surprise on the first request (0.2.9).
  if (storageOptions.public !== undefined) publicPrefixes(storageOptions.public);
  return {
    name: 'storage',
    register(app: Application) {
      app.i18n.add('en', storageMessages.en);
      app.i18n.add('es', storageMessages.es);
      app.singleton(storageToken, () => {
        const bucket = app.env[binding];
        if (!isR2Bucket(bucket)) throw new AppError('internal', 'storage.errors.binding_missing', { params: { binding } });
        const secret = app.env[secretBinding];
        if (!isStrongSecret(secret)) throw new AppError('internal', 'storage.errors.app_key_missing');
        return createStorageWith(bucket, secret, storageOptions);
      });
    },
  };
}
