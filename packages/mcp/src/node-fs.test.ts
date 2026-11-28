import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { confinedPath, nodeFileSystem, OutsideRootError } from './node-fs.js';

describe('nodeFileSystem', () => {
  it('writes (creating dirs), reads, and lists recursively relative to dir, skipping node_modules/.git', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sb-fs-'));
    const fs = nodeFileSystem();
    await fs.write(join(root, 'a/b/c.ts'), 'x');
    await fs.write(join(root, 'top.md'), 'y');
    mkdirSync(join(root, 'node_modules/p'), { recursive: true });
    writeFileSync(join(root, 'node_modules/p/i.js'), '');
    mkdirSync(join(root, '.git'));
    writeFileSync(join(root, '.git/HEAD'), '');
    expect(await fs.read(join(root, 'a/b/c.ts'))).toBe('x');
    expect(await fs.list(root)).toEqual(['a/b/c.ts', 'top.md']);
    expect(await fs.list(join(root, 'a'))).toEqual(['b/c.ts']);
  });

  it('a missing file reads null and a missing dir lists nothing; other errors throw', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sb-fs-'));
    const fs = nodeFileSystem();
    expect(await fs.read(join(root, 'nope'))).toBeNull();
    expect(await fs.list(join(root, 'nope'))).toEqual([]);
    writeFileSync(join(root, 'file'), '');
    expect(await fs.list(join(root, 'file'))).toEqual([]);
    expect(await fs.read(join(root, 'file', 'below'))).toBeNull();
    await expect(fs.read(root)).rejects.toThrow();
    await expect(fs.list('\0bad')).rejects.toThrow();
  });

  it('SEC-019: writeInside follows links that stay inside and refuses links (file, folder, junction, dangling) out', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sb-fs-'));
    const outside = mkdtempSync(join(tmpdir(), 'sb-out-'));
    const fs = nodeFileSystem();
    await fs.writeInside(join(root, 'fresh'), 'a/b.ts', 'x');
    expect(readFileSync(join(root, 'fresh/a/b.ts'), 'utf8')).toBe('x');
    mkdirSync(join(root, 'real'));
    symlinkSync(join(root, 'real'), join(root, 'in'), 'junction');
    await fs.writeInside(root, 'in/c.ts', 'y');
    expect(readFileSync(join(root, 'real/c.ts'), 'utf8')).toBe('y');
    writeFileSync(join(outside, 'victim'), 'precious');
    symlinkSync(join(outside, 'victim'), join(root, 'file-link'));
    symlinkSync(outside, join(root, 'dir-link'));
    symlinkSync(outside, join(root, 'junction'), 'junction');
    symlinkSync(join(outside, 'gone'), join(root, 'dangling'));
    for (const p of ['file-link', 'dir-link/new.ts', 'junction/deep/new.ts', 'dangling', 'a/../../x', 'a//b']) {
      await expect(fs.writeInside(root, p, 'evil'), p).rejects.toBeInstanceOf(OutsideRootError);
    }
    expect(readFileSync(join(outside, 'victim'), 'utf8')).toBe('precious');
    expect(existsSync(join(outside, 'new.ts')) || existsSync(join(outside, 'deep')) || existsSync(join(outside, 'gone'))).toBe(false);
    writeFileSync(join(root, 'plain'), '');
    await expect(confinedPath(root, 'plain/below.ts')).resolves.toBe(join(root, 'plain/below.ts'));
  });
});
