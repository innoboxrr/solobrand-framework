/** P24-180: adopting a generated file writes its base and turns its manifest entry into `adopted`. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { guard, verify } from '../checks/checks.js';
import { MANIFEST_PATH, type AppSpec } from '../contracts.js';
import { generate } from '../engine/index.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest, serializeManifest, skeletonHash } from '../manifest/manifest.js';
import { adopt } from './adopt.js';
import { baseHash, basePath, ownershipState } from './ownership.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const spec = JSON.parse(readFileSync(join(here, '../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
const POLICY = 'app/policies/BookingPolicy.ts';

async function app() {
  const fs = memoryFileSystem();
  await generate(spec, fs, { root: '' });
  fs.files.set('app.json', JSON.stringify(spec));
  return fs;
}

describe('adopt', () => {
  it('writes the base and the adopted entry; guard is quiet; generate leaves the file as the app wrote it', async () => {
    const fs = await app();
    const generated = fs.files.get(POLICY) ?? '';
    const edited = generated.replace('index: () => true,', 'index: (user) => user.id > 0,');
    fs.files.set(POLICY, edited);
    expect((await guard(fs, '')).map((f) => f.kind)).toEqual(['edited_outside_hueco']);

    const r = await adopt(fs, '', 'edited');
    expect(r).toEqual({ adopted: [POLICY], already: [], refused: [], written: [basePath(POLICY), MANIFEST_PATH] });
    expect(fs.files.get(basePath(POLICY))).toBe(generated);
    const entry = parseManifest(fs.files.get(MANIFEST_PATH) ?? null)?.files[POLICY];
    expect(entry).toMatchObject({ kind: 'adopted', hash: await skeletonHash(generated), base: await baseHash(generated) });
    expect(await ownershipState(POLICY, entry, edited)).toBe('adopted');
    expect(await guard(fs, '')).toEqual([]);

    await generate(spec, fs, { root: '' });
    expect(fs.files.get(POLICY)).toBe(edited);
    expect(await adopt(fs, '', [POLICY])).toEqual({ adopted: [], already: [POLICY], refused: [], written: [] });
  });

  it('refuses, writing nothing: a protected path, a file it does not generate, a missing one, a stale app.json', async () => {
    const fs = await app();
    const before = fs.files.get(MANIFEST_PATH);
    expect((await adopt(fs, '', ['src/worker.ts', POLICY])).refused).toEqual([{ path: 'src/worker.ts', reason: 'protected' }]);
    expect((await adopt(fs, '', ['README.md'])).refused).toEqual([{ path: 'README.md', reason: 'not_generated' }]);
    expect((await adopt(fs, '', ['app/services/mine.ts'])).refused).toEqual([{ path: 'app/services/mine.ts', reason: 'not_generated' }]);
    fs.files.delete(POLICY);
    expect((await adopt(fs, '', [POLICY])).refused).toEqual([{ path: POLICY, reason: 'missing' }]);
    const fresh = await app();
    fresh.files.set('app.json', JSON.stringify({ ...spec, locales: ['es'] }));
    expect((await adopt(fresh, '', [POLICY])).refused).toEqual([{ path: POLICY, reason: 'stale_spec' }]);
    expect(fs.files.get(MANIFEST_PATH)).toBe(before);
    expect([...fs.files.keys()].some((k) => k.startsWith('.solobrand/base/'))).toBe(false);
  });

  it('keeps the code inside the huecos in the base (what the framework generated with them)', async () => {
    const fs = await app();
    const path = 'app/http/requests/booking/StoreBookingRequest.ts';
    const withHueco = (fs.files.get(path) ?? '').replace('// @hueco store.before\n', '// @hueco store.before\n    data = { ...data, notes: String(data.notes ?? \'\').trim() };\n');
    fs.files.set(path, withHueco.replace('override readonly status = 201;', 'override readonly status = 200;'));
    expect((await adopt(fs, '', [path])).adopted).toEqual([path]);
    expect(fs.files.get(basePath(path))).toBe(withHueco);
  });

  it('verify catches a hand-edited manifest: a generated file listed as once, or an adopted entry whose base does not match', async () => {
    const fs = await app();
    const m = parseManifest(fs.files.get(MANIFEST_PATH) ?? null);
    const entry = m?.files[POLICY];
    if (m === null || entry === undefined) throw new Error('no manifest');
    fs.files.set(MANIFEST_PATH, serializeManifest({ ...m, files: { ...m.files, [POLICY]: { ...entry, kind: 'once' } } }));
    expect((await verify(fs, '')).filter((f) => f.path === POLICY).map((f) => f.kind)).toEqual(['manifest_mismatch']);
    fs.files.set(MANIFEST_PATH, serializeManifest({ ...m, files: { ...m.files, [POLICY]: { ...entry, kind: 'adopted', base: 'b'.repeat(64) } } }));
    expect((await verify(fs, '')).filter((f) => f.path === POLICY).map((f) => f.kind)).toEqual(['manifest_mismatch']);
    // The real thing: adopt writes a manifest verify accepts.
    fs.files.set(MANIFEST_PATH, serializeManifest(m));
    fs.files.set(POLICY, (fs.files.get(POLICY) ?? '').replace('index: () => true,', 'index: (user) => user.id > 0,'));
    await adopt(fs, '', [POLICY]);
    expect((await verify(fs, '')).filter((f) => f.path === POLICY)).toEqual([]);
  });
});
