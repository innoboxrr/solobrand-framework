/** A minimal in-memory R2Bucket: enough of the binding for @solobrand/storage. */
export function memoryR2(): R2Bucket & { readonly objects: Map<string, { bytes: Uint8Array; type: string }> } {
  const objects = new Map<string, { bytes: Uint8Array; type: string }>();
  const toObject = (key: string, o: { bytes: Uint8Array; type: string }) => ({
    key,
    size: o.bytes.byteLength,
    uploaded: new Date('2026-11-28T12:00:00.000Z'),
    httpMetadata: { contentType: o.type },
    httpEtag: '"etag"',
    body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(o.bytes); c.close(); } }),
  });
  const bucket = {
    objects,
    async put(key: string, value: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
      const o = { bytes: value, type: opts?.httpMetadata?.contentType ?? 'application/octet-stream' };
      objects.set(key, o);
      return toObject(key, o);
    },
    async get(key: string) {
      const o = objects.get(key);
      return o ? toObject(key, o) : null;
    },
    async head(key: string) {
      const o = objects.get(key);
      return o ? toObject(key, o) : null;
    },
    async delete(key: string) {
      objects.delete(key);
    },
    async list(opts?: { prefix?: string; limit?: number }) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(opts?.prefix ?? '')).slice(0, opts?.limit ?? 1000);
      return { objects: keys.map((k) => toObject(k, objects.get(k)!)), truncated: false, delimitedPrefixes: [] };
    },
  };
  return bucket as unknown as R2Bucket & { readonly objects: Map<string, { bytes: Uint8Array; type: string }> };
}
