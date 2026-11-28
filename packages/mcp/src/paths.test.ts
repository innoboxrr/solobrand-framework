import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { posix, win32 } from 'node:path';
import type { FileSystem } from '@solobrand/generator';
import { nodeFileSystem } from './node-fs.js';
import { callTool, insideRoot, installedPackages, isInside, pathApi, resolveInside, type ToolContext } from './tools.js';

const SPEC = JSON.stringify({ app: 'demo', models: { Nota: { fields: { texto: 'string' } } } });

/** A fake FileSystem with Windows paths: keys use `\`, `list` answers POSIX paths relative to dir (like nodeFileSystem). */
function win32Fs(files: Record<string, string>): FileSystem {
  return {
    read: (p) => Promise.resolve(files[win32.normalize(p)] ?? null),
    write: () => Promise.reject(new Error('read-only')),
    list: (dir) => {
      const prefix = `${win32.normalize(dir)}\\`;
      return Promise.resolve(Object.keys(files).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length).split('\\').join('/')).sort());
    },
  };
}

describe('pathApi', () => {
  it('uses win32 for drive, UNC or backslash roots and POSIX otherwise, whatever the host', () => {
    expect(pathApi('C:\\app')).toBe(win32);
    expect(pathApi('c:/app')).toBe(win32);
    expect(pathApi('\\\\server\\share\\app')).toBe(win32);
    expect(pathApi('/app')).toBe(posix);
  });
});

describe('insideRoot on win32 roots', () => {
  it('keeps paths inside the root, either separator', () => {
    expect(insideRoot('C:\\app', 'app.json')).toBe('C:\\app\\app.json');
    expect(insideRoot('C:\\app', 'specs/other.json')).toBe('C:\\app\\specs\\other.json');
    expect(insideRoot('C:\\app', 'a\\..\\b.json')).toBe('C:\\app\\b.json');
    // Windows paths are case-insensitive.
    expect(insideRoot('C:\\app', 'C:\\APP\\x.json')).toBe('C:\\APP\\x.json');
    expect(insideRoot('\\\\srv\\share\\app', 'x.json')).toBe('\\\\srv\\share\\app\\x.json');
  });

  it('refuses parent dirs, other drives, drive-relative, rooted and UNC paths', () => {
    for (const p of ['..\\x.json', '../x.json', 'a\\..\\..\\x.json', 'D:\\x.json', 'D:x.json', '\\Windows\\x.json', 'C:\\Windows\\x.json', 'C:\\app2\\x.json', '\\\\evil\\share\\x.json', 'x\0.json']) {
      expect(insideRoot('C:\\app', p), p).toBeNull();
    }
  });

  it('isInside compares whole segments', () => {
    expect(isInside('C:\\app', 'C:\\app')).toBe(true);
    expect(isInside('C:\\app', 'C:\\app\\..app')).toBe(true);
    expect(isInside('C:\\app', 'C:\\apple')).toBe(false);
    expect(isInside('/app', '/apple')).toBe(false);
  });
});

describe('tools on a win32 app root', () => {
  const ctx = (files: Record<string, string>): ToolContext => ({ cwd: 'C:\\work\\app', fs: win32Fs(files), knowledge: [] });

  it('spec_validate reads .\\app.json and a nested path, and refuses escapes', async () => {
    const c = ctx({ 'C:\\work\\app\\app.json': SPEC, 'C:\\work\\app\\specs\\b.json': SPEC, 'C:\\work\\secret.json': SPEC });
    expect((await callTool('spec_validate', {}, c)).text).toContain('"demo"');
    expect((await callTool('spec_validate', { path: 'specs\\b.json' }, c)).isError).toBeUndefined();
    for (const path of ['..\\secret.json', 'C:\\work\\secret.json', 'D:\\app.json']) {
      const r = await callTool('spec_validate', { path }, c);
      expect(r.isError).toBe(true);
      expect(r.text).toContain('outside');
    }
  });

  it('package_list walks up node_modules with Windows paths, nearest first', async () => {
    const fs = win32Fs({
      'C:\\work\\app\\node_modules\\@solobrand\\core\\package.json': JSON.stringify({ version: '0.2.0', description: 'Container' }),
      'C:\\work\\node_modules\\@solobrand\\core\\package.json': JSON.stringify({ version: '0.1.0' }),
      'C:\\node_modules\\@solobrand\\http\\package.json': JSON.stringify({ version: '0.1.0', description: 'Router' }),
    });
    expect(await installedPackages(fs, 'C:\\work\\app')).toEqual([
      { name: '@solobrand/core', version: '0.2.0', description: 'Container' },
      { name: '@solobrand/http', version: '0.1.0', description: 'Router' },
    ]);
  });
});

describe('symlinks (real file system)', () => {
  function app(): { root: string; outside: string } {
    const base = mkdtempSync(join(tmpdir(), 'sb-link-'));
    const root = join(base, 'app');
    const outside = join(base, 'outside');
    mkdirSync(root);
    mkdirSync(outside);
    writeFileSync(join(root, 'app.json'), SPEC);
    writeFileSync(join(outside, 'app.json'), SPEC);
    // A junction needs no privileges on Windows; elsewhere it is a plain dir symlink.
    symlinkSync(outside, join(root, 'link'), 'junction');
    return { root, outside };
  }

  it('a link inside the app that points outside is refused; real files inside pass', async () => {
    const { root } = app();
    const fs = nodeFileSystem();
    const ctx: ToolContext = { cwd: root, fs, realpath: (p) => fs.realpath(p), knowledge: [] };
    const r = await callTool('spec_validate', { path: 'link/app.json' }, ctx);
    expect(r.isError).toBe(true);
    expect(r.text).toContain('outside');
    expect(await resolveInside(ctx, 'link/app.json')).toBeNull();
    expect((await callTool('spec_validate', {}, ctx)).text).toContain('"demo"');
    // A missing file is not an escape: it reads as missing.
    expect((await callTool('spec_validate', { path: 'link/nope.json' }, ctx)).text).toContain('No app.json');
  });

  it('an app root reached through a link still works (the root is resolved too)', async () => {
    const { root } = app();
    const base = mkdtempSync(join(tmpdir(), 'sb-root-'));
    const linkedRoot = join(base, 'app-link');
    symlinkSync(root, linkedRoot, 'junction');
    const fs = nodeFileSystem();
    const ctx: ToolContext = { cwd: linkedRoot, fs, realpath: (p) => fs.realpath(p), knowledge: [] };
    expect((await callTool('spec_validate', {}, ctx)).text).toContain('"demo"');
    expect((await callTool('spec_validate', { path: 'link/app.json' }, ctx)).isError).toBe(true);
    // Without realpath, the root's lexical check is all there is.
    expect(await resolveInside({ cwd: '/nowhere', fs, knowledge: [], realpath: () => Promise.resolve(null) }, 'a.json')).toBe('/nowhere/a.json');
  });

  it('nodeFileSystem.realpath: null when missing, other errors throw', async () => {
    const fs = nodeFileSystem();
    expect(await fs.realpath(join(tmpdir(), 'sb-definitely-missing', 'x'))).toBeNull();
    await expect(fs.realpath('\0bad')).rejects.toThrow();
  });
});
