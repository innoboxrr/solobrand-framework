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
  /**
   * Refused above this (default 10 MiB). A body held in memory (or a stream of unknown
   * length) never passes `HARD_MAX_BYTES` (25 MiB); a stream with its `length` may go up
   * to `STREAM_MAX_BYTES` (100 MiB), a video say, without being held in memory.
   */
  readonly maxBytes?: number;
  /**
   * The exact byte length of a `ReadableStream` body (the request's `Content-Length`).
   * Needed to stream past `HARD_MAX_BYTES`; a stream that brings more or fewer bytes is
   * refused and nothing is stored.
   */
  readonly length?: number;
  /** MIME allowlist, e.g. ['image/png', 'image/jpeg']. */
  readonly accept?: readonly string[];
}

export interface Storage {
  put(key: string, body: ReadableStream | ArrayBuffer | string, options: PutOptions): Promise<Result<StoredFile>>;
  /** With `range`, only those bytes (R2's own range read): how `servePublic` answers `Range`. */
  get(key: string, options?: { readonly range?: R2Range }): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
  list(prefix: string, limit?: number): Promise<StoredFile[]>;
  /** A URL the app serves that expires (HMAC with the app secret). */
  signedUrl(key: string, ttlSeconds: number): Promise<string>;
  /**
   * Whether `key` is under one of the app's public prefixes (app.json `storage.public`, 0.2.9).
   * Absent when the app declares no list; `servePublic` then serves as before 0.2.9.
   */
  isPublic?(key: string): boolean;
}

export const storageToken: Token<Storage> = token<Storage>('storage');

/** Throws `internal` (`storage.errors.app_key_missing`) for a weak secret. */
export function createStorage(bucket: R2Bucket, secret: string): Storage {
  return createStorageWith(bucket, secret);
}

export { createStorageWith, publicPrefixes, isStrongSecret, DEFAULT_MAX_BYTES, HARD_MAX_BYTES, STREAM_MAX_BYTES, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT, type StorageOptions } from './storage.js';
export { normalizeKey, normalizePrefix, oddKey, assertKey, userKey, userPrefix, encodeKeyPath, decodeKeyPath, MAX_KEY_LENGTH } from './keys.js';
export { DEFAULT_ACCEPT, ACTIVE_TYPES, INLINE_TYPES, normalizeMime, isAccepted, sniff, looksLikeMarkup, checkContent } from './mime.js';
export { signUrl, verifySignedUrl, MAX_TTL_SECONDS, DEFAULT_BASE_PATH, type SignOptions } from './signing.js';
export {
  serveSigned,
  servePublic,
  servePrivate,
  type PrivateServeOptions,
  parseRange,
  type ByteRange,
  signedFileHandler,
  contentDisposition,
  DEFAULT_PUBLIC_CACHE,
  type ServeOptions,
  type PublicServeOptions,
  type SignedFileContext,
} from './serve.js';
export { storageProvider, isR2Bucket, type StorageProviderOptions } from './provider.js';
export { storageMessages } from './messages.js';
