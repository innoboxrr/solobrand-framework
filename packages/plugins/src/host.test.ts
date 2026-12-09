import { AppError } from '@solobrand/core';
import type { HttpContext } from '@solobrand/http';
import { describe, expect, it } from 'vitest';
import { fieldError, idParam, invalid, parseJson } from './host-http.js';
import { HOST_PARTS, HOST_VERSION, exportedNames, hostModuleExports, hostPartOfModule, missingHostExports, parseHostDeclaration } from './host.js';
import { parsePluginManifest, parseThemeManifest } from './manifest.js';
import { pluginsMessages } from './messages.js';
import { resolvePlugins } from './resolve.js';
import { plugin } from './resolve.test.js';

const base = {
  id: 'acme.demo.notes',
  version: '1.0.0',
  name: { es: 'Notas', en: 'Notes' },
  description: { es: 'Notas', en: 'Notes' },
  publisher: 'acme',
  targets: { '*': '*' },
  framework: '^0.1',
};

const declaration = (host: Record<string, unknown>, exports: Record<string, unknown>) => ({ name: '@solobrand/host', private: true, host, exports });

describe('the host contract', () => {
  it('is version 1.3 (currency 1.1, team 1.1, media-server 1.3), every part has modules, and each module belongs to one part', () => {
    expect(HOST_VERSION).toBe('1.3.0');
    expect(hostPartOfModule('currency')).toBe('currency');
    expect(hostPartOfModule('media-server')).toBe('media-server');
    expect(missingHostExports('media-server', 'export async function importMedia() {}\n')).toEqual([]);
    expect(missingHostExports('media-server', 'export const x = 1;\n')).toEqual(['importMedia']);
    expect(hostPartOfModule('site-shared')).toBe('site');
    expect(hostPartOfModule('team')).toBe('team');
    expect(hostPartOfModule('nope')).toBeNull();
    const modules = Object.values(HOST_PARTS).flatMap((p) => Object.keys(p.modules));
    expect(new Set(modules).size).toBe(modules.length);
  });

  it('a manifest declares host parts as a range or { range, optional }, and an unknown part is refused', () => {
    const r = parsePluginManifest({ ...base, host: { team: '^1', site: { range: '^1', optional: true } } });
    expect(r.ok && r.manifest.host).toEqual({ team: { range: '^1', optional: false }, site: { range: '^1', optional: true } });
    const bad = parsePluginManifest({ ...base, host: { payroll: '^1' } });
    expect(bad.ok).toBe(false);
    expect(parseThemeManifest({ ...base, host: { site: '^1' } }).ok).toBe(true);
  });

  it('`*` in targets serves any app, whatever its version', () => {
    const p = plugin('acme.demo.notes', { targets: { '*': '*' } });
    expect(resolvePlugins([p], [], { app: 'minimal', appVersion: '0.1.0', framework: '0.1.4' }).ok).toBe(true);
  });

  it('a required part the app does not provide, or provides in another major, fails; an optional one does not', () => {
    const ctx = { app: 'ecommerce', appVersion: '1.2.0', framework: '0.1.4' };
    const needs = plugin('acme.demo.notes', { host: { team: { range: '^1', optional: false }, site: { range: '^1', optional: true } } });
    expect(resolvePlugins([needs], [], { ...ctx, host: { team: '1.0.0' } }).ok).toBe(true);
    expect(resolvePlugins([needs], [], ctx).issues.map((i) => [i.key, i.path])).toEqual([['plugins.resolve.host_missing', 'acme.demo.notes.host.team']]);
    expect(resolvePlugins([needs], [], { ...ctx, host: { team: '2.0.0' } }).issues.map((i) => i.key)).toEqual(['plugins.resolve.host_version']);
  });

  it('reads the app declaration: name, known parts in the major, every module exported', () => {
    const ok = parseHostDeclaration(declaration({ team: '1.0.0', site: '1.2.0' }, { './team': './team.ts', './site': './site.tsx', './site-shared': './site-shared.ts' }));
    expect(ok.ok && ok.declaration.parts).toEqual({ team: '1.0.0', site: '1.2.0' });
    const keys = (json: unknown): string[] => {
      const r = parseHostDeclaration(json);
      return r.ok ? [] : r.issues.map((i) => i.key);
    };
    expect(keys({ name: 'host' })).toEqual(['plugins.host.bad_package']);
    expect(keys(declaration({ team: '1.0.0' }, {}))).toEqual(['plugins.host.missing_export']);
    expect(keys(declaration({ site: '1.0.0' }, { './site': './site.ts' }))).toEqual(['plugins.host.missing_export']);
    expect(keys(declaration({ team: '2.0.0' }, { './team': './team.ts' }))).toEqual(['plugins.host.bad_version']);
    expect(keys(declaration({ payroll: '1.0.0' }, {}))).toEqual(['plugins.host.unknown_part']);
    expect(keys(declaration({ team: '1.0.0' }, { './team': '../app/team.ts' }))).toEqual(['plugins.host.bad_export', 'plugins.host.missing_export']);
    expect(keys({ name: '@solobrand/host', exports: {} })).toEqual(['plugins.host.no_parts']);
  });

  it('knows what a facade exports, and what it misses of its part', () => {
    const src = "export { a, b as c, type D } from './x.js';\nexport type { E } from './y.js';\nexport async function f() {}\nexport const g = 1;\nexport interface H {}\n";
    expect([...(exportedNames(src) ?? [])].sort()).toEqual(['D', 'E', 'H', 'a', 'c', 'f', 'g']);
    expect(exportedNames("export * from './all.js';")).toBeNull();
    expect(missingHostExports('team', 'export async function requireManager() {}')).toEqual([]);
    expect(missingHostExports('http', "export { bodyOf, dbOf } from '@solobrand/plugins';")).toEqual(['nowIso', 'idParam', 'invalid', 'fieldError', 'parseJson']);
  });

  it('every new key has its text in es and en', () => {
    for (const key of Object.keys(pluginsMessages.en)) expect(pluginsMessages.es).toHaveProperty([key]);
    for (const key of Object.keys(pluginsMessages.es)) expect(pluginsMessages.en).toHaveProperty([key]);
  });
});

describe('the http part (hostHttp)', () => {
  const ctx = (params: Record<string, string>): HttpContext => ({ params }) as unknown as HttpContext;

  it('idParam takes a positive integer or answers 404', () => {
    expect(idParam(ctx({ id: '42' }))).toBe(42);
    expect(idParam(ctx({ product: '7' }), 'product')).toBe(7);
    for (const raw of ['0', '-1', '1e3', 'abc', '99999999999999999', '']) expect(() => idParam(ctx({ id: raw }))).toThrow(AppError);
  });

  it('parseJson falls back on empty or broken JSON', () => {
    expect(parseJson('{"a":1}', {})).toEqual({ a: 1 });
    expect(parseJson('{', { b: 2 })).toEqual({ b: 2 });
    expect(parseJson(null, [])).toEqual([]);
  });

  it('invalid and fieldError answer 422 with one entry per path, params with the key', () => {
    const e = invalid([{ path: 'title.es', key: 'x.required' }, { path: '', key: 'x.max', params: { max: 5 } }], 'content');
    expect(e.code).toBe('validation_failed');
    expect(e.errors).toEqual({ 'content.title.es': ['x.required'], content: ['x.max?max=5'] });
    expect(fieldError('text', 'notes.too_long', { max: 500 }).errors).toEqual({ text: ['notes.too_long?max=500'] });
  });
});

describe('team 1.1: permissions (P24-129)', () => {
  const v10 = 'export async function requireManager() {}\n';
  const v11 = v10 + 'export async function requirePermission() {}\nexport async function can() { return false; }\n';
  it('an app declaring team 1.0 owes only requireManager; 1.1 or later also requirePermission and can', () => {
    expect(hostModuleExports('team')).toEqual(['requireManager']);
    expect(hostModuleExports('team', '1.1.0')).toEqual(['requireManager', 'requirePermission', 'can']);
    expect(hostModuleExports('team', '1.3.2')).toEqual(['requireManager', 'requirePermission', 'can']);
    expect(missingHostExports('team', v10, '1.0.0')).toEqual([]);
    expect(missingHostExports('team', v10)).toEqual([]);
    expect(missingHostExports('team', v10, '1.1.0')).toEqual(['requirePermission', 'can']);
    expect(missingHostExports('team', v11, '1.1.0')).toEqual([]);
    expect(hostModuleExports('nope')).toEqual([]);
  });
  it('a plugin asking team ^1.1 does not install in an app that declares team 1.0', () => {
    const p = plugin('s.e.catalog', { host: { team: { range: '^1.1', optional: false } } });
    const r = resolvePlugins([p], [], { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.34', host: { team: '1.0.0' } });
    expect(r.ok).toBe(false);
    expect(resolvePlugins([p], [], { app: 'ecommerce', appVersion: '1.0.0', framework: '0.1.34', host: { team: '1.1.0' } }).ok).toBe(true);
  });
});
