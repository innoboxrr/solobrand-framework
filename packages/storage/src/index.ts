/**
 * @solobrand/storage — public contracts (FROZEN by F0) + stubs. Implemented by F8 (P24-63).
 * Files live in the app's own R2 bucket (binding `FILES`).
 */
import { notImplemented, token, type Result, type Token } from '@solobrand/core';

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

export function createStorage(_bucket: R2Bucket, _secret: string): Storage {
  return notImplemented('F8 storage');
}
