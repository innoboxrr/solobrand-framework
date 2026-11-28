/**
 * Body parsing with a hard size cap. The stream is counted as it is read, so
 * a lying or missing Content-Length cannot get past the limit.
 */
import { AppError } from '@solobrand/core';
import type { Input } from '@solobrand/validation';

/** Defines an own property: `__proto__` from a form is a key, never a prototype. */
/**
 * 415: a body in a media type the kernel does not read (AUD-38). Core's error codes have no
 * 415 (proposed in CONTRACT-CHANGES.md), so the code stays `validation_failed` and the
 * status says 415; the renderer honours it.
 */
export class UnsupportedMediaTypeError extends AppError {
  constructor(type: string) {
    super('validation_failed', 'errors.unsupported_media_type', { params: { type } });
    Object.defineProperty(this, 'status', { value: 415, enumerable: true });
  }
}

export function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

export async function readCapped(request: Request, max: number): Promise<Uint8Array> {
  const declared = request.headers.get('content-length');
  if (declared !== null && declared.trim() !== '') {
    const n = Number(declared);
    if (Number.isFinite(n) && n > max) throw new AppError('payload_too_large', 'errors.payload_too_large', { params: { max } });
  }
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new AppError('payload_too_large', 'errors.payload_too_large', { params: { max } });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function mediaType(request: Request): string {
  return (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/** Repeated keys (and `key[]`) collect into arrays. */
export function entriesToInput(entries: Iterable<[string, unknown]>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [rawKey, value] of entries) {
    const isList = rawKey.endsWith('[]');
    const key = isList ? rawKey.slice(0, -2) : rawKey;
    const has = Object.prototype.hasOwnProperty.call(out, key);
    const current = has ? out[key] : undefined;
    if (Array.isArray(current)) current.push(value);
    else if (has) setOwn(out, key, [current, value]);
    else setOwn(out, key, isList ? [value] : value);
  }
  return out;
}

export async function parseBody(request: Request, max: number): Promise<Input> {
  if (request.method === 'GET' || request.method === 'HEAD') return {};
  const bytes = await readCapped(request, max);
  if (bytes.byteLength === 0) return {};
  const type = mediaType(request);
  if (type === 'application/json' || type.endsWith('+json')) {
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
    } catch {
      throw new AppError('validation_failed', 'errors.invalid_json');
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new AppError('validation_failed', 'errors.invalid_json');
    return value as Input;
  }
  if (type === 'application/x-www-form-urlencoded') {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
    } catch {
      throw new AppError('validation_failed', 'errors.invalid_body');
    }
    return entriesToInput(new URLSearchParams(text));
  }
  if (type === 'multipart/form-data') {
    let form: FormData;
    try {
      form = await new Response(bytes, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
    } catch {
      throw new AppError('validation_failed', 'errors.invalid_body');
    }
    return entriesToInput(form.entries() as Iterable<[string, unknown]>);
  }
  throw new UnsupportedMediaTypeError(type || 'none');
}
