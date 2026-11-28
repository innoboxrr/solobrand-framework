/** `createStorage(bucket, secret)` — the R2-backed `Storage`. */
import { AppError, err, ok, type Result } from '@solobrand/core';
import type { PutOptions, Storage, StoredFile } from './index.js';
import { assertKey, normalizeKey, normalizePrefix } from './keys.js';
import { DEFAULT_ACCEPT, SNIFF_BYTES, checkContent, isAccepted, normalizeMime } from './mime.js';
import { signUrl, type SignOptions } from './signing.js';

/** `PutOptions.maxBytes` default: 10 MiB. */
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
/**
 * A streamed body is held in memory once (R2 needs a known length), so no single put may
 * exceed this: 25 MiB leaves room in a 128 MB isolate for the request and the app (AUD-07).
 */
export const HARD_MAX_BYTES = 25 * 1024 * 1024;
export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 1000;

export interface StorageOptions extends SignOptions {}

const fieldError = (code: 'validation_failed' | 'payload_too_large', messageKey: string, params?: Record<string, string | number>): AppError =>
  new AppError(code, messageKey, params ? { params, errors: { file: [messageKey] } } : { errors: { file: [messageKey] } });

/** What a put has read: the chunks as they arrived (never copied twice), their total, the head. */
interface Body {
  readonly chunks: readonly Uint8Array[];
  readonly size: number;
  readonly head: Uint8Array;
}

/** An in-memory body is used as is: its size is its byteLength, nothing is copied. */
function fromBytes(body: ArrayBuffer | ArrayBufferView | string): Uint8Array {
  if (typeof body === 'string') return new TextEncoder().encode(body);
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
}

/** The first `SNIFF_BYTES` across the chunks (a small copy only when the first chunk is short). */
function headOf(chunks: readonly Uint8Array[]): Uint8Array {
  const first = chunks[0] ?? new Uint8Array(0);
  if (first.byteLength >= SNIFF_BYTES || chunks.length <= 1) return first.subarray(0, SNIFF_BYTES);
  const head = new Uint8Array(SNIFF_BYTES);
  let at = 0;
  for (const c of chunks) {
    if (at >= SNIFF_BYTES) break;
    const part = c.subarray(0, SNIFF_BYTES - at);
    head.set(part, at);
    at += part.byteLength;
  }
  return head.subarray(0, at);
}

/**
 * Reads at most `maxBytes`, counting what actually arrives (never trusting a declared
 * length). One byte over and the source is cancelled: the rest is never read.
 */
async function readCapped(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Body | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
      size += chunk.byteLength;
      if (size > maxBytes) {
        await reader.cancel('payload_too_large').catch(() => undefined);
        return null;
      }
      if (chunk.byteLength > 0) chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return { chunks, size, head: headOf(chunks) };
}

type FixedLengthStreamCtor = new (length: number) => TransformStream<Uint8Array, Uint8Array>;

/**
 * What goes to R2, without concatenating the chunks into a second copy (AUD-07): one chunk
 * as is; several through the Workers `FixedLengthStream` (R2 then knows the length). Only
 * outside Workers, where it does not exist, are they joined.
 */
function r2Value(body: Body): Uint8Array | ReadableStream<Uint8Array> {
  if (body.chunks.length <= 1) return body.chunks[0] ?? new Uint8Array(0);
  const Fixed = (globalThis as { FixedLengthStream?: FixedLengthStreamCtor }).FixedLengthStream;
  if (Fixed) {
    const { readable, writable } = new Fixed(body.size);
    void (async () => {
      const writer = writable.getWriter();
      try {
        for (const c of body.chunks) await writer.write(c);
        await writer.close();
      } catch (e) {
        await writer.abort(e).catch(() => undefined);
      }
    })();
    return readable;
  }
  const out = new Uint8Array(body.size);
  let at = 0;
  for (const c of body.chunks) {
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

const MIN_HEX_LENGTH = 64;
const MIN_ENCODED_LENGTH = 43;
const MIN_DISTINCT_CHARS = 8;
const MAX_PATTERN_PERIOD = 16;
const PLACEHOLDERS = ['changeme', 'password', 'secret', 'letmein', 'qwerty', 'solobrand', 'testkey', 'example', 'default', 'placeholder', 'yourapp', '123456', 'abcdef'];

/**
 * A signing secret we accept (SEC-012, SEC-017) — the criterion of http's
 * `testKeyAcceptable`: the shape of ≥ 32 random bytes (64+ hex, or 43+ base64/base64url
 * characters before any `=` padding), ≥ 8 distinct characters, not periodic
 * (`abcdefgh` × 4), and no placeholder word once separators are dropped (`CHANGE_ME_…`).
 * What `sb new` / `sb dev` write (32 random bytes, base64url) always passes.
 */
export function isStrongSecret(secret: unknown): secret is string {
  if (typeof secret !== 'string') return false;
  const hex = /^[0-9a-f]+$/i.test(secret);
  const body = secret.replace(/={1,2}$/, '');
  if (hex ? secret.length < MIN_HEX_LENGTH : !/^[A-Za-z0-9_\-+/]+$/.test(body) || body.length < MIN_ENCODED_LENGTH) return false;
  if (new Set(body.toLowerCase()).size < MIN_DISTINCT_CHARS) return false;
  for (let period = 1; period <= MAX_PATTERN_PERIOD; period++) {
    let periodic = true;
    for (let i = period; i < body.length && periodic; i++) if (body[i] !== body[i - period]) periodic = false;
    if (periodic) return false;
  }
  const lower = body.toLowerCase().replace(/[-_+/]/g, '');
  return !PLACEHOLDERS.some((word) => lower.includes(word));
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
      let read: Body | null;
      if (body instanceof ReadableStream) {
        read = await readCapped(body as ReadableStream<Uint8Array>, maxBytes);
      } else {
        const bytes = fromBytes(body);
        read = bytes.byteLength > maxBytes ? null : { chunks: [bytes], size: bytes.byteLength, head: bytes.subarray(0, SNIFF_BYTES) };
      }
      if (read === null) return err(fieldError('payload_too_large', 'storage.errors.too_large', { max: maxBytes }));
      if (checkContent(type, read.head) !== 'ok') {
        return err(fieldError('validation_failed', 'storage.errors.content_mismatch'));
      }
      const stored = await bucket.put(k.value, r2Value(read), { httpMetadata: { contentType: type } });
      return ok(stored ? toStoredFile(stored) : { key: k.value, size: read.size, contentType: type, uploadedAt: new Date((options.now ?? Date.now)()).toISOString() });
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
