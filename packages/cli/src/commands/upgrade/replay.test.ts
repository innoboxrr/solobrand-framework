/** The replay of sb upgrade (0.2.10): what an upgrade writes, from the app's files alone, the same every time. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pinFramework, replayUpgrade } from './replay.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const VERSION = (JSON.parse(readFileSync(join(CLI, 'package.json'), 'utf8')) as { version: string }).version;
const fixture = (name: string) => readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__', name), 'utf8');

describe('pinFramework', () => {
  it('pins every @solobrand/* to the version; a local package and the rest stay', () => {
    const pkg = '{\n  "dependencies": {\n    "@solobrand/core": "0.2.8",\n    "@solobrand/host": "file:./host",\n    "zod": "^4.0.0"\n  },\n  "devDependencies": { "@solobrand/cli": "0.2.8" }\n}\n';
    expect(pinFramework(pkg, '0.2.9')).toBe('{\n  "dependencies": {\n    "@solobrand/core": "0.2.9",\n    "@solobrand/host": "file:./host",\n    "zod": "^4.0.0"\n  },\n  "devDependencies": { "@solobrand/cli": "0.2.9" }\n}\n');
  });
});

describe('replayUpgrade', () => {
  it('replays only an upgrade to this cli version', async () => {
    await expect(replayUpgrade({ files: {}, from: '0.2.8', to: '9.9.9' })).rejects.toThrow(/replays an upgrade to/);
    await expect(replayUpgrade({ files: {}, from: VERSION, to: VERSION })).rejects.toThrow(/no upgrade/);
    // Past the limits: refused before anything runs.
    const many = Object.fromEntries(Array.from({ length: 5_001 }, (_, i) => [`f${i}.txt`, 'x']));
    await expect(replayUpgrade({ files: many, from: '0.2.8', to: VERSION })).rejects.toThrow(/too large/);
  });

  it('the child sees no variable of the host (SB·6): a codemod could not read a secret', async () => {
    process.env['SB_REPLAY_TEST_SECRET'] = 'not-a-real-secret';
    try {
      const { spawnSync } = await import('node:child_process');
      const r = spawnSync(process.execPath, ['-e', "process.stdout.write(String(process.env.SB_REPLAY_TEST_SECRET))"], { env: { PATH: process.env['PATH'] ?? '' }, encoding: 'utf8' });
      expect(r.stdout).toBe('undefined');
      const src = readFileSync(join(CLI, 'src/commands/upgrade/replay.ts'), 'utf8');
      expect(src).toContain('env: minimalEnv(home)');
      expect(src).toContain('env: minimalEnv(dir)');
    } finally {
      delete process.env['SB_REPLAY_TEST_SECRET'];
    }
  });

  it("a template app of 0.2.8: the codemods' files, the pins and the ledger step; the same twice", async () => {
    const files = {
      'package.json': '{\n  "name": "shop",\n  "dependencies": {\n    "@solobrand/core": "0.2.8",\n    "@solobrand/storage": "0.2.8"\n  }\n}\n',
      'app/providers/StorageServiceProvider.ts': fixture('storage-provider-0.2.8.ts.txt'),
      'app/providers/DatabaseServiceProvider.ts': fixture('database-provider-0.2.8.ts.txt'),
      '.solobrand/codemods.json': '{\n  "applied": []\n}\n',
    };
    const one = await replayUpgrade({ files, from: '0.2.8', to: VERSION });
    // 0.2.15 adds the workflow that deletes merged claude/* branches (.github: protected, so the replay must produce it).
    expect(Object.keys(one.files)).toEqual(['.github/workflows/clean-merged-branches.yml', 'app/providers/DatabaseServiceProvider.ts', 'app/providers/StorageServiceProvider.ts', 'package.json']);
    expect(one.files['package.json']).toContain(`"@solobrand/core": "${VERSION}"`);
    expect(one.files['app/providers/DatabaseServiceProvider.ts']).toContain('d1From(app.env, binding)');
    expect(one.ledger).toContain('@solobrand/cli@0.2.9:./codemods/0.2.9-storage.mjs');
    const two = await replayUpgrade({ files, from: '0.2.8', to: VERSION });
    expect(two.files).toEqual(one.files);
    expect(two.ledger).toEqual(one.ledger);
    // A step the ledger already lists does not run again.
    const done = await replayUpgrade({ files: { ...files, '.solobrand/codemods.json': JSON.stringify({ applied: one.ledger.map((id) => ({ id, at: 'x' })) }) }, from: '0.2.8', to: VERSION });
    expect(done.ledger).toEqual([]);
    expect(Object.keys(done.files)).toEqual(['package.json']);
  });
});
