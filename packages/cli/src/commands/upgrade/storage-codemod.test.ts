/** The 0.2.9 codemod of @solobrand/cli: app.json storage.public wired into the storage provider (SB·6). */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { runCodemods, type CodemodStep } from './codemods.js';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const fixture = (name: string) => readFileSync(join(CLI, 'src/commands/upgrade/__fixtures__', name), 'utf8');
const OLD_PROVIDER = fixture('storage-provider-0.2.8.ts.txt');
const OLD_APP = fixture('app-json-0.2.8.json.txt');
const OLD_DB = fixture('database-provider-0.2.8.ts.txt');
const NOW_DB = readFileSync(join(CLI, '../../templates/app/app/providers/DatabaseServiceProvider.ts'), 'utf8');
const NOW_PROVIDER = readFileSync(join(CLI, '../../templates/app/app/providers/StorageServiceProvider.ts'), 'utf8');
const NOW_APP = readFileSync(join(CLI, '../../templates/app/app.json'), 'utf8');
const STEP: CodemodStep = { package: '@solobrand/cli', version: '0.2.9', module: './codemods/0.2.9-storage.mjs', dir: CLI };

async function upgrade(files: Record<string, string>) {
  const cwd = tempDir('sb-storage-');
  writeFiles(cwd, files);
  const logs: string[] = [];
  const r = await runCodemods({ cwd, steps: [STEP], from: () => '0.2.8', to: '0.2.9', log: (m) => logs.push(m) });
  const read = (p: string): string | null => (existsSync(join(cwd, p)) ? readFileSync(join(cwd, p), 'utf8') : null);
  return { r, logs, read };
}

describe('codemod 0.2.9: storage.public', () => {
  it('an app sb new 0.2.8 wrote (it serves nothing) becomes exactly the template of now; again, nothing', async () => {
    const { r, read } = await upgrade({ 'app.json': OLD_APP, 'app/providers/StorageServiceProvider.ts': OLD_PROVIDER, 'app/providers/DatabaseServiceProvider.ts': OLD_DB });
    expect(r.changed).toEqual(['app.json', 'app/providers/DatabaseServiceProvider.ts', 'app/providers/StorageServiceProvider.ts']);
    expect(read('app.json')).toBe(NOW_APP);
    expect(read('app/providers/StorageServiceProvider.ts')).toBe(NOW_PROVIDER);
    expect(read('app/providers/DatabaseServiceProvider.ts')).toBe(NOW_DB);
    expect((await upgrade({ 'app.json': NOW_APP, 'app/providers/StorageServiceProvider.ts': NOW_PROVIDER, 'app/providers/DatabaseServiceProvider.ts': NOW_DB })).r.changed).toEqual([]);
  });

  it('an app that serves files is not guessed for: the list is left to the person, and said', async () => {
    const media = "import { servePublic } from '@solobrand/storage';\nexport const m = (ctx: any) => servePublic(ctx.request, storageOf(ctx), 'site/a.png');\n";
    const { r, read, logs } = await upgrade({ 'app.json': OLD_APP, 'app/providers/StorageServiceProvider.ts': OLD_PROVIDER, 'app/http/media.ts': media });
    expect(r.changed).toEqual(['app/providers/StorageServiceProvider.ts']);
    expect(read('app.json')).toBe(OLD_APP);
    expect(logs.some((l) => l.includes('app/http/media.ts') && l.includes('by hand') && l.includes('sb verify --strict'))).toBe(true);
  });

  it('a provider of its own is left alone and told', async () => {
    const own = OLD_PROVIDER.replace('databaseConfig.schema.parse(databaseConfig.defaults({})).files', "'MEDIA'");
    const { r, logs } = await upgrade({ 'app.json': OLD_APP, 'app/providers/StorageServiceProvider.ts': own });
    expect(r.changed).toEqual(['app.json']);
    expect(logs.some((l) => l.includes('StorageServiceProvider.ts') && l.includes('by hand'))).toBe(true);
  });
});
