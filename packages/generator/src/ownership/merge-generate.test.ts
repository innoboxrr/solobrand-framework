/** P24-180: `sb generate` merges the framework's change into an adopted file (three-way, by lines). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MANIFEST_PATH, type AppSpec } from '../contracts.js';
import { generate } from '../engine/index.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest, serializeManifest, skeletonHash } from '../manifest/manifest.js';
import { verify } from '../checks/checks.js';
import { adopt, resolve } from './adopt.js';
import { baseHash, basePath, mergePath, ownershipState } from './ownership.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const spec = JSON.parse(readFileSync(join(here, '../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;
const POLICY = 'app/policies/BookingPolicy.ts';
const OLD_LINE = '/** Deny by default: an ability not listed here is refused. */';
const PREVIOUS = '/** Deny by default (an older framework said it this way). */';

/** An app that adopted the policy while the framework still generated it with `PREVIOUS`. */
async function adopted(appEdit: (text: string) => string) {
  const fs = memoryFileSystem();
  await generate(spec, fs, { root: '' });
  fs.files.set('app.json', JSON.stringify(spec));
  const generated = fs.files.get(POLICY) ?? '';
  expect(generated).toContain(OLD_LINE);
  fs.files.set(POLICY, appEdit(generated));
  expect((await adopt(fs, '', [POLICY])).adopted).toEqual([POLICY]);
  // Pretend the base was written by an older framework: its text had PREVIOUS where today's has OLD_LINE.
  const older = generated.replace(OLD_LINE, PREVIOUS);
  fs.files.set(basePath(POLICY), older);
  fs.files.set(POLICY, appEdit(older));
  // …and the manifest recorded that older base, as an older adopt would have.
  const m = parseManifest(fs.files.get(MANIFEST_PATH) ?? null);
  const entry = m?.files[POLICY];
  if (m === null || entry === undefined) throw new Error('no manifest');
  fs.files.set(MANIFEST_PATH, serializeManifest({ ...m, files: { ...m.files, [POLICY]: { ...entry, hash: await skeletonHash(older), base: await baseHash(older) } } }));
  return { fs, generated };
}

const appEdit = (t: string): string => t.replace('index: () => true,', 'index: (user) => user.id > 0,');

describe('generate merges into adopted files', () => {
  it('a clean merge: the framework’s change lands, the app’s stays, the base and the entry move on', async () => {
    const { fs, generated } = await adopted(appEdit);
    const r = await generate(spec, fs, { root: '' });
    expect(r).toMatchObject({ merged: [POLICY], conflicts: [], refused: [] });
    expect(fs.files.get(POLICY)).toBe(appEdit(generated));
    expect(fs.files.get(basePath(POLICY))).toBe(generated);
    expect(parseManifest(fs.files.get(MANIFEST_PATH) ?? null)?.files[POLICY]).toMatchObject({ kind: 'adopted', base: await baseHash(generated) });
    expect(fs.files.has(mergePath(POLICY))).toBe(false);
    // Nothing new from the framework: a second run changes nothing.
    expect(await generate(spec, fs, { root: '' })).toMatchObject({ merged: [], conflicts: [] });
  });

  it('a conflict: the file is left as the app wrote it and the merge waits; resolving it and generating again closes it', async () => {
    const mine = '/** Deny by default, and the app says so its own way. */';
    const { fs, generated } = await adopted((t) => t.replace(PREVIOUS, mine).replace(OLD_LINE, mine));
    const before = fs.files.get(POLICY);
    const r = await generate(spec, fs, { root: '' });
    expect(r).toMatchObject({ merged: [], conflicts: [POLICY] });
    expect(fs.files.get(POLICY)).toBe(before);
    const pending = fs.files.get(mergePath(POLICY)) ?? '';
    expect(pending).toContain('<<<<<<< app');
    expect(pending).toContain(mine);
    expect(pending).toContain(OLD_LINE);
    const entry = parseManifest(fs.files.get(MANIFEST_PATH) ?? null)?.files[POLICY];
    expect(await ownershipState(POLICY, entry, before ?? null, fs.files.has(mergePath(POLICY)))).toBe('merge_pending');
    expect((await verify(fs, '')).filter((f) => f.path === POLICY).map((f) => f.kind)).toEqual(['merge_pending']);
    // The person takes the framework's line: the next run sees the same change on both sides.
    fs.files.set(POLICY, generated);
    expect(await generate(spec, fs, { root: '' })).toMatchObject({ conflicts: [] });
    expect(fs.files.has(mergePath(POLICY))).toBe(false);
    expect(fs.files.get(basePath(POLICY))).toBe(generated);
    expect((await verify(fs, '')).filter((f) => f.path === POLICY)).toEqual([]);
  });

  it('resolve: the person keeps the framework line plus their own change; the base moves and the merge does not come back (A.4)', async () => {
    const mine = '/** Deny by default, and the app says so its own way. */';
    const { fs, generated } = await adopted((t) => t.replace(PREVIOUS, mine).replace(OLD_LINE, mine));
    expect((await generate(spec, fs, { root: '' })).conflicts).toEqual([POLICY]);
    // Not resolved yet: markers left in the file are refused, and so is a file with no merge.
    fs.files.set(POLICY, fs.files.get(mergePath(POLICY)) ?? '');
    expect((await resolve(fs, '', [POLICY])).refused).toEqual([{ path: POLICY, reason: 'markers_left' }]);
    expect((await resolve(fs, '', ['app/policies/CustomerPolicy.ts'])).refused).toEqual([{ path: 'app/policies/CustomerPolicy.ts', reason: 'not_adopted' }]);
    // The answer: the framework's line, with the app's own comment on it.
    const answer = generated.replace(OLD_LINE, `${OLD_LINE} // mía`);
    fs.files.set(POLICY, answer);
    const r = await resolve(fs, '', [POLICY]);
    expect(r).toMatchObject({ resolved: [POLICY], refused: [], removed: [mergePath(POLICY)] });
    expect(fs.files.has(mergePath(POLICY))).toBe(false);
    expect(fs.files.get(basePath(POLICY))).toBe(generated);
    expect(await generate(spec, fs, { root: '' })).toMatchObject({ merged: [], conflicts: [] });
    expect(fs.files.get(POLICY)).toBe(answer);
    expect((await verify(fs, '')).filter((f) => f.path === POLICY)).toEqual([]);
    expect((await resolve(fs, '', [POLICY])).refused).toEqual([{ path: POLICY, reason: 'no_merge' }]);
  });
});
