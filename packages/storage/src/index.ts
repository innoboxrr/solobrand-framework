/**
 * @solobrand/storage — public contracts (FROZEN by F0) + stubs. Implemented by F8 (P24-63).
 * Files live in the app's own R2 bucket (binding `FILES`).
 */
import { token, type Result, type Token } from '@solobrand/core';
import { createStorageWith } from './storage.js';

export interface StoredFile {
  readonly key: string;
  readonly size: number;
  readonly contentType: string;
  readonly uploadedAt: string;
}

export interface PutOptions {
  readonly contentType: string;
  /** Refused above this (default 10 MiB). */
  readonly maxBytes?: number;
  /** MIME allowlist, e.g. ['image/png', 'image/jpeg']. */
  readonly accept?: readonly string[];
}

export interface Storage {
  put(key: string, body: ReadableStream | ArrayBuffer | string, options: PutOptions): Promise<Result<StoredFile>>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
  list(prefix: string, limit?: number): Promise<StoredFile[]>;
  /** A URL the app serves that expires (HMAC with the app secret). */
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
}

export const storageToken: Token<Storage> = token<Storage>('storage');

/** Throws `internal` (`storage.errors.app_key_missing`) for a weak secret. */
export function createStorage(bucket: R2Bucket, secret: string): Storage {
  return createStorageWith(bucket, secret);
}

export { createStorageWith, isStrongSecret, DEFAULT_MAX_BYTES, HARD_MAX_BYTES, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT, type StorageOptions } from './storage.js';
export { normalizeKey, normalizePrefix, assertKey, userKey, userPrefix, encodeKeyPath, decodeKeyPath, MAX_KEY_LENGTH } from './keys.js';
export { DEFAULT_ACCEPT, ACTIVE_TYPES, INLINE_TYPES, normalizeMime, isAccepted, sniff, looksLikeMarkup, checkContent } from './mime.js';
export { signUrl, verifySignedUrl, MAX_TTL_SECONDS, DEFAULT_BASE_PATH, type SignOptions } from './signing.js';
export {
  serveSigned,
  servePublic,
  signedFileHandler,
  contentDisposition,
  DEFAULT_PUBLIC_CACHE,
  type ServeOptions,
  type PublicServeOptions,
  type SignedFileContext,
} from './serve.js';
export { storageProvider, isR2Bucket, type StorageProviderOptions } from './provider.js';
export { storageMessages } from './messages.js';
