/** `createStorage(bucket, secret)` — the R2-backed `Storage`. */
import { AppError, err, ok, type Result } from '@solobrand/core';
import type { PutOptions, Storage, StoredFile } from './index.js';
import { assertKey, normalizeKey, normalizePrefix } from './keys.js';
import { DEFAULT_ACCEPT, SNIFF_BYTES, checkContent, isAccepted, normalizeMime } from './mime.js';
import { signUrl, type SignOptions } from './signing.js';

/** `PutOptions.maxBytes` default: 10 MiB. */
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
/** The body is buffered (R2 needs a known length), so no single put may exceed this. */
export const HARD_MAX_BYTES = 100 * 1024 * 1024;
export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 1000;

export interface StorageOptions extends SignOptions {}

const fieldError = (code: 'validation_failed' | 'payload_too_large', messageKey: string, params?: Record<string, string | number>): AppError =>
  new AppError(code, messageKey, params ? { params, errors: { file: [messageKey] } } : { errors: { file: [messageKey] } });

function toStream(body: ReadableStream | ArrayBuffer | ArrayBufferView | string): ReadableStream<Uint8Array> {
  if (body instanceof ReadableStream) return body as ReadableStream<Uint8Array>;
  const bytes =
    typeof body === 'string'
      ? new TextEncoder().encode(body)
      : body instanceof ArrayBuffer
        ? new Uint8Array(body)
        : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/**
 * Reads at most `maxBytes`, counting what actually arrives (never trusting a declared
 * length). One byte over and the source is cancelled: the rest is never read.
 */
async function readCapped(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel('payload_too_large').catch(() => undefined);
        return null;
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function toStoredFile(o: R2Object): StoredFile {
  return {
    key: o.key,
    size: o.size,
    contentType: o.httpMetadata?.contentType ?? 'application/octet-stream',
    uploadedAt: o.uploaded.toISOString(),
  };
}

function resolveMaxBytes(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_BYTES;
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new AppError('internal', 'storage.errors.invalid_max_bytes', { params: { maxBytes: String(value) } });
  }
  return Math.min(value, HARD_MAX_BYTES);
}

/**
 * A signing secret we accept: 32+ characters, not the template's `change-me…`
 * placeholder (SEC-012), not one character repeated.
 */
export function isStrongSecret(secret: unknown): secret is string {
  return typeof secret === 'string' && secret.length >= 32 && !/change-?me/i.test(secret) && new Set(secret).size >= 8;
}

export function createStorageWith(bucket: R2Bucket, secret: string, options: StorageOptions = {}): Storage {
  if (!isStrongSecret(secret)) throw new AppError('internal', 'storage.errors.app_key_missing');
  return {
    async put(key, body, putOptions: PutOptions): Promise<Result<StoredFile>> {
      const k = normalizeKey(key);
      if (!k.ok) return k;
      const maxBytes = resolveMaxBytes(putOptions.maxBytes);
      const type = normalizeMime(putOptions.contentType);
      if (type === null || !isAccepted(type, putOptions.accept ?? DEFAULT_ACCEPT)) {
        return err(fieldError('validation_failed', 'storage.errors.type_not_allowed'));
      }
      const bytes = await readCapped(toStream(body), maxBytes);
      if (bytes === null) return err(fieldError('payload_too_large', 'storage.errors.too_large', { max: maxBytes }));
      if (checkContent(type, bytes.subarray(0, SNIFF_BYTES)) !== 'ok') {
        return err(fieldError('validation_failed', 'storage.errors.content_mismatch'));
      }
      const stored = await bucket.put(k.value, bytes, { httpMetadata: { contentType: type } });
      return ok(stored ? toStoredFile(stored) : { key: k.value, size: bytes.byteLength, contentType: type, uploadedAt: new Date((options.now ?? Date.now)()).toISOString() });
    },

    async get(key) {
      return bucket.get(assertKey(key));
    },

    async delete(key) {
      await bucket.delete(assertKey(key));
    },

    async list(prefix, limit = DEFAULT_LIST_LIMIT) {
      const p = normalizePrefix(prefix);
      if (!p.ok) throw p.error;
      const n = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), MAX_LIST_LIMIT) : DEFAULT_LIST_LIMIT;
      const listed = await bucket.list({ prefix: p.value, limit: n, include: ['httpMetadata'] });
      return listed.objects.map(toStoredFile);
    },

    signedUrl(key, ttlSeconds) {
      return signUrl(secret, key, ttlSeconds, options);
    },
  };
}
