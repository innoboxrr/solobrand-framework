import { AppError } from '@solobrand/core';
import type { Middleware } from '../contracts.js';

function tooLarge(max: number): never {
  throw new AppError('payload_too_large', 'security.payload_too_large', { params: { max } });
}

/**
 * Reads at most `max` bytes of a stream; raises payload_too_large as soon as
 * one more byte arrives (it never buffers past the limit) and cancels the rest.
 * The kernel's `ctx.body()` can use it too.
 */
export async function readLimited(stream: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> {
  if (stream === null) return new Uint8Array(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        // Not awaited: a tee branch's cancel settles only once every branch cancels.
        void reader.cancel().catch(() => undefined);
        tooLarge(max);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Refuses bodies larger than `bytes`: by `Content-Length` before reading, and
 * by counting the stream when there is none (chunked) or it lies. Because the
 * body is counted on a clone, the original stays readable for the handler.
 */
export function bodyLimit(bytes: number): Middleware {
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw new TypeError('bodyLimit: bytes must be a non-negative integer');
  return async (ctx, next) => {
    const request = ctx.request;
    const declared = request.headers.get('Content-Length');
    if (declared !== null) {
      // Strict digits only: "1e9", "-1", " 10, 20" are not lengths.
      if (!/^\d+$/.test(declared.trim())) throw new AppError('validation_failed', 'security.payload_too_large', { params: { max: bytes } });
      if (Number(declared.trim()) > bytes) tooLarge(bytes);
    }
    if (request.body !== null && !request.bodyUsed) {
      // Count the real bytes (a client may omit or understate Content-Length).
      try {
        await readLimited(request.clone().body, bytes);
      } catch (error) {
        // Cancel the original branch too, so the upload itself is aborted.
        void request.body.cancel().catch(() => undefined);
        throw error;
      }
    }
    return next();
  };
}
