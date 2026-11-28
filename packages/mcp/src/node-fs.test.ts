import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nodeFileSystem } from './node-fs.js';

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
});
