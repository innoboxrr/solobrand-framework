import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { frameworkVersion } from './index.js';

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

/** An app whose installed core hides package.json behind `exports` (as 0.1.24 and older do). */
async function appWithCore(version: string, exportsField: Record<string, unknown>): Promise<string> {
  const app = await mkdtemp(join(tmpdir(), 'sb-fw-'));
  dirs.push(app);
  await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'demo', type: 'module' }));
  const core = join(app, 'node_modules', '@solobrand', 'core');
  await mkdir(join(core, 'dist'), { recursive: true });
  await writeFile(join(core, 'dist', 'index.js'), 'export {};\n');
  await writeFile(join(core, 'package.json'), JSON.stringify({ name: '@solobrand/core', version, type: 'module', exports: exportsField }));
  return app;
}

describe('frameworkVersion', () => {
  it("reads the app's core version even when exports only has '.' (never 0.0.0)", async () => {
    const app = await appWithCore('9.8.7', { '.': { import: './dist/index.js' } });
    expect(frameworkVersion(app)).toBe('@solobrand/core@9.8.7');
  });

  it('finds core from a subdirectory of the app (node_modules walk)', async () => {
    const app = await appWithCore('9.8.6', { '.': { import: './dist/index.js' } });
    const sub = join(app, 'src', 'deep');
    await mkdir(sub, { recursive: true });
    expect(frameworkVersion(sub)).toBe('@solobrand/core@9.8.6');
  });

  it("falls back to the CLI's own core: the workspace version, not 0.0.0", async () => {
    const empty = await mkdtemp(join(tmpdir(), 'sb-fw-'));
    dirs.push(empty);
    const core = JSON.parse(readFileSync(fileURLToPath(new URL('../../../core/package.json', import.meta.url)), 'utf8')) as { version: string };
    expect(frameworkVersion(empty)).toBe(`@solobrand/core@${core.version}`);
  });
});
