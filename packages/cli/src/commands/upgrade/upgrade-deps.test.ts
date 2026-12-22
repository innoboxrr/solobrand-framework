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
  it('is published, versioned by framework version, and names a @solobrand package only as a lockstep requirement', () => {
    expect(doc.contract).toBe('upgrade-deps@1');
    expect(pkg.files).toContain('upgrade-deps.json');
    for (const [version, entry] of Object.entries(doc.versions)) {
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
      for (const name of Object.keys(entry.allows)) expect(name.startsWith('@solobrand/')).toBe(false);
      // A @solobrand/* package moves with the others: never a range of its own, only "lockstep" (SoloBrand's push check reads it so).
      for (const [name, range] of Object.entries(entry.requires)) expect(name.startsWith('@solobrand/') ? range === 'lockstep' : range !== 'lockstep', `${version} ${name}`).toBe(true);
      expect(entry.why.length).toBeGreaterThan(0);
    }
  });

  it('0.2.0 adds @solobrand/actions in lockstep: what its codemod writes is the version of the other @solobrand/*', async () => {
    expect(doc.versions['0.2.0']?.requires).toEqual({ '@solobrand/actions': 'lockstep' });
    const codemod = (await import(join(CLI, pkg.solobrand.codemods['0.2.0'] ?? ''))) as { addActionsDependency: (t: string) => string | null };
    const out = JSON.parse(codemod.addActionsDependency(JSON.stringify({ dependencies: { '@solobrand/core': '0.2.3', '@solobrand/http': '0.2.3' } })) ?? '{}') as { dependencies: Record<string, string> };
    expect(out.dependencies['@solobrand/actions']).toBe('0.2.3');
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
