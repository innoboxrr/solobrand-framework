/** An in-memory R2Bucket: enough of the API for storage's tests. */
interface Entry {
  readonly bytes: Uint8Array;
  readonly contentType: string | undefined;
  readonly uploaded: Date;
}

async function bytesOf(value: unknown): Promise<Uint8Array> {
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value.slice();
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (value instanceof ReadableStream) return new Uint8Array(await new Response(value).arrayBuffer());
  throw new Error('memory R2: unsupported body');
}

type Range = { offset?: number; length?: number; suffix?: number };

function objectOf(key: string, e: Entry, withBody: boolean, range?: Range): R2Object | R2ObjectBody {
  const base = {
    key,
    version: '1',
    size: e.bytes.byteLength,
    etag: `e-${e.bytes.byteLength}`,
    httpEtag: `"e-${e.bytes.byteLength}"`,
    uploaded: e.uploaded,
    httpMetadata: e.contentType === undefined ? {} : { contentType: e.contentType },
    customMetadata: {},
    storageClass: 'Standard',
    checksums: {},
    writeHttpMetadata() {},
  };
  if (!withBody) return base as unknown as R2Object;
  let bytes = e.bytes;
  if (range) {
    const size = e.bytes.byteLength;
    const start = range.suffix !== undefined ? Math.max(0, size - range.suffix) : (range.offset ?? 0);
    // R2 refuses a range that starts past the end.
    if (start >= size && size > 0) throw new Error('memory R2: InvalidRange');
    const end = range.length !== undefined ? Math.min(size, start + range.length) : size;
    bytes = e.bytes.subarray(start, end);
  }
  return {
    ...base,
    body: new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(bytes.slice());
        c.close();
      },
    }),
    bodyUsed: false,
    arrayBuffer: async () => bytes.slice().buffer,
    text: async () => new TextDecoder().decode(bytes),
  } as unknown as R2ObjectBody;
}

export interface MemoryR2 extends R2Bucket {
  readonly objects: Map<string, Entry>;
  readonly calls: string[];
}

export function memoryR2(): MemoryR2 {
  const objects = new Map<string, Entry>();
  const calls: string[] = [];
  const bucket = {
    objects,
    calls,
    async head(key: string) {
      calls.push(`head ${key}`);
      const e = objects.get(key);
      return e ? objectOf(key, e, false) : null;
    },
    async get(key: string, options?: { range?: Range }) {
      calls.push(options?.range ? `get ${key} ${JSON.stringify(options.range)}` : `get ${key}`);
      const e = objects.get(key);
      return e ? objectOf(key, e, true, options?.range) : null;
    },
    async put(key: string, value: unknown, options?: R2PutOptions) {
      calls.push(`put ${key}`);
      const meta = options?.httpMetadata;
      const contentType = meta && !(meta instanceof Headers) ? meta.contentType : undefined;
      const e: Entry = { bytes: await bytesOf(value), contentType, uploaded: new Date('2026-11-28T00:00:00Z') };
      objects.set(key, e);
      return objectOf(key, e, false);
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        calls.push(`delete ${k}`);
        objects.delete(k);
      }
    },
    async list(options?: R2ListOptions) {
      calls.push(`list ${options?.prefix ?? ''}`);
      const prefix = options?.prefix ?? '';
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, options?.limit ?? 1000);
      return { objects: keys.map((k) => objectOf(k, objects.get(k) as Entry, false)), truncated: false, delimitedPrefixes: [] };
    },
    createMultipartUpload() {
      throw new Error('not in the fake');
    },
    resumeMultipartUpload() {
      throw new Error('not in the fake');
    },
  };
  return bucket as unknown as MemoryR2;
}
