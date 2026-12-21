/** SB·6b: without typescript the semantic checks cannot run; under --strict that fails the push check. */
import { describe, expect, it, vi } from 'vitest';
import type { AppSpec, Manifest } from '../contracts.js';
import { memoryFileSystem } from '../engine/fs.js';

vi.mock('typescript', () => {
  throw new Error('typescript is not installed');
});

describe('semantic checks without typescript', () => {
  it('advisory normally, an error under --strict (nothing passes unseen)', async () => {
    const { checkSemantics } = await import('./semantic.js');
    const spec = { app: 'x', models: {} } as AppSpec;
    const manifest = { version: 1, framework: '0', spec: '', files: {} } as Manifest;
    const fs = memoryFileSystem();
    expect(await checkSemantics(fs, '', spec, manifest)).toEqual([expect.objectContaining({ kind: 'semantic_unchecked', advisory: true })]);
    const strict = await checkSemantics(fs, '', spec, manifest, { strict: true });
    expect(strict).toHaveLength(1);
    expect(strict[0]).toMatchObject({ kind: 'semantic_unchecked' });
    expect(strict[0]?.advisory).toBeUndefined();
  });
});
