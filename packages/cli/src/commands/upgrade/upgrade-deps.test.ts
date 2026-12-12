/** `upgrade-deps.json` (contract upgrade-deps@1): what an upgrade changes in the app's dependencies. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CLI = fileURLToPath(new URL('../../../', import.meta.url));
const doc = JSON.parse(readFileSync(join(CLI, 'upgrade-deps.json'), 'utf8')) as {
  contract: string;
  versions: Record<string, { requires: Record<string, string>; allows: Record<string, string>; why: string }>;
};
const pkg = JSON.parse(readFileSync(join(CLI, 'package.json'), 'utf8')) as { files: string[]; solobrand: { codemods: Record<string, string> } };
const TEMPLATE = JSON.parse(readFileSync(join(CLI, '../../templates/app/package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies?: Record<string, string> };

describe('upgrade-deps.json', () => {
  it('is published, versioned by framework version, and never names a @solobrand package', () => {
    expect(doc.contract).toBe('upgrade-deps@1');
    expect(pkg.files).toContain('upgrade-deps.json');
    for (const [version, entry] of Object.entries(doc.versions)) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
      for (const name of [...Object.keys(entry.requires), ...Object.keys(entry.allows)]) expect(name.startsWith('@solobrand/')).toBe(false);
      expect(entry.why.length).toBeGreaterThan(0);
    }
  });

  it('what a version requires is what its codemod writes and what sb new writes now', async () => {
    const zod = doc.versions['0.1.59'];
    expect(zod?.requires).toEqual({ zod: '^4.6.7' });
    const codemod = (await import(join(CLI, pkg.solobrand.codemods['0.1.59'] ?? ''))) as { bumpZod: (t: string) => string | null };
    expect(JSON.parse(codemod.bumpZod('{ "dependencies": { "zod": "^3.24.1" } }') ?? '{}').dependencies.zod).toBe(zod?.requires['zod']);
    const deps = { ...TEMPLATE.dependencies, ...(TEMPLATE.devDependencies ?? {}) };
    for (const [name, range] of Object.entries({ ...zod?.requires, ...zod?.allows })) expect(deps[name]).toBe(range);
  });
});
