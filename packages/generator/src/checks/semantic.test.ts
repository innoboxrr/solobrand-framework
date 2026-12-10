/** P24-180: the security of routes, requests and models, checked on the code (it holds once a file is adopted). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AppSpec, Manifest } from '../contracts.js';
import { MANIFEST_PATH } from '../contracts.js';
import { generate } from '../engine/index.js';
import { memoryFileSystem } from '../engine/fs.js';
import { parseManifest, serializeManifest } from '../manifest/manifest.js';
import { checkSemantics } from './semantic.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const spec = JSON.parse(readFileSync(join(here, '../../fixtures/bookings.app.json'), 'utf8')) as AppSpec;

async function app() {
  const fs = memoryFileSystem();
  await generate(spec, fs, { root: '' });
  const manifest = parseManifest(fs.files.get(MANIFEST_PATH) ?? null) as Manifest;
  return { fs, manifest };
}

const adopt = (m: Manifest, path: string): Manifest => {
  const e = m.files[path];
  if (e === undefined) throw new Error(`no ${path}`);
  return { ...m, files: { ...m.files, [path]: { ...e, kind: 'adopted', base: 'b'.repeat(64) } } };
};

const kinds = (fs: readonly { kind: string; path: string; advisory?: true }[]) => fs.map((f) => [f.kind, f.path, f.advisory === true ? 'advisory' : 'error']);

describe('semantic checks', () => {
  it('the generated app has none', async () => {
    const { fs, manifest } = await app();
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([]);
  });

  it('a route taken out of auth: an error in an adopted file, advisory in the app’s own; @public marks a hand route', async () => {
    const { fs, manifest } = await app();
    const path = 'app/routes/booking.ts';
    const text = fs.files.get(path) ?? '';
    const open = text.replace(", middleware: ['auth']", '');
    expect(open).not.toBe(text);
    fs.files.set(path, open);
    expect(kinds(await checkSemantics(fs, '', spec, adopt(manifest, path)))).toEqual([['route_unauthenticated', path, 'error']]);
    expect(kinds(await checkSemantics(fs, '', spec, manifest))).toEqual([['route_unauthenticated', path, 'advisory']]);
    // A route added to the adopted file outside auth is reported unless app.json lists it public.
    fs.files.set(path, text.replace('export function bookingRoutes(router: Router): void {\n', "export function bookingRoutes(router: Router): void {\n  router.post('/api/hooks/pay', pay);\n  router.group({ prefix: '/api/hooks' }, (r) => r.post('/mail', mail));\n"));
    expect(await checkSemantics(fs, '', spec, adopt(manifest, path))).toMatchObject([
      { kind: 'route_unauthenticated', path, line: 10, messageKey: 'generator.finding.route_not_public', params: { route: 'POST /api/hooks/pay' } },
      { kind: 'route_unauthenticated', path, line: 11, params: { route: 'POST /api/hooks/mail' } },
    ]);
    const declared = { ...spec, public: { routes: ['POST /api/hooks/pay', 'POST /api/hooks/mail'] } };
    expect(await checkSemantics(fs, '', declared, adopt(manifest, path))).toEqual([]);
    // The app's own hand routes and requests of no model: not judged, unless --strict.
    fs.files.set(path, text);
    fs.files.set('app/routes/hooks.ts', "export function hooks(r: any) {\n  r.post('/api/hooks/pay', pay);\n  r.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (g: any) => g.get('/addresses', list));\n}\n");
    fs.files.set('app/http/requests/public/StorePublicContactRequest.ts', 'export class StorePublicContactRequest extends FormRequest {\n  override authorize(): boolean {\n    return true;\n  }\n}\n');
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([]);
  });

  it('--strict (SoloBrand’s push check): every file of app/ is judged, as errors; app.json `public` and the buyer middleware open it', async () => {
    const { fs, manifest } = await app();
    fs.files.set('app/routes/hooks.ts', "export function hooks(r: any) {\n  r.post('/api/hooks/pay', pay);\n  r.group({ prefix: '/api/buyer', middleware: ['buyer'] }, (g: any) => g.get('/addresses', list));\n}\n");
    fs.files.set('app/http/requests/public/StorePublicContactRequest.ts', 'export class StorePublicContactRequest extends FormRequest {\n  override authorize(): boolean {\n    return true;\n  }\n}\n');
    const strict = await checkSemantics(fs, '', spec, manifest, { strict: true });
    expect(kinds(strict)).toEqual([
      ['route_unauthenticated', 'app/routes/hooks.ts', 'error'],
      ['request_unauthorized', 'app/http/requests/public/StorePublicContactRequest.ts', 'error'],
    ]);
    expect(strict[1]?.messageKey).toBe('generator.finding.request_not_public');
    const declared = { ...spec, public: { routes: ['POST /api/hooks/pay'], requests: ['StorePublicContactRequest'] } };
    expect(await checkSemantics(fs, '', declared, manifest, { strict: true })).toEqual([]);
  });

  it('a request that authorizes everyone, or writes its raw input', async () => {
    const { fs, manifest } = await app();
    const path = 'app/http/requests/booking/StoreBookingRequest.ts';
    const text = fs.files.get(path) ?? '';
    const bad = text.replace("return allows(ctx, 'store', Booking);", 'return true;').replace('insert({ ...data,', 'insert({ ...input,');
    expect(bad).not.toBe(text);
    fs.files.set(path, bad);
    const r = await checkSemantics(fs, '', spec, adopt(manifest, path));
    expect(kinds(r)).toEqual([
      ['request_unauthorized', path, 'error'],
      ['mass_assignment', path, 'error'],
    ]);
    expect(r[0]?.message).toContain('StoreBookingRequest');
  });

  it('a model whose fillable lists its owner column', async () => {
    const { fs, manifest } = await app();
    const path = 'app/models/Booking.ts';
    fs.files.set(path, (fs.files.get(path) ?? '').replace("fillable: readonly string[] = ['customer_id',", "fillable: readonly string[] = ['user_id', 'customer_id',"));
    expect(kinds(await checkSemantics(fs, '', spec, manifest))).toEqual([['mass_assignment', path, 'advisory']]);
  });

  it('round-trips the manifest it was given (no write)', async () => {
    const { fs, manifest } = await app();
    const before = serializeManifest(manifest);
    await checkSemantics(fs, '', spec, manifest);
    expect(fs.files.get(MANIFEST_PATH)).toBe(before);
  });
});
