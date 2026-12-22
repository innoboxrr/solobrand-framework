/**
 * M12 (SB·6b): an app — and a clone of it — is born with the two doors wired, door B OFF, and no
 * key in the repository: SoloBrand generates SOLOBRAND_ACTIONS_KEY per app when it deploys it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TEMPLATE = fileURLToPath(new URL('../../../../../templates/app/', import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === 'dist') return [];
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

describe('the template carries no key and wires both doors', () => {
  it('no SoloBrand key or token value anywhere in the repository it starts', () => {
    for (const file of files(TEMPLATE)) {
      const text = readFileSync(file, 'utf8');
      const rel = relative(TEMPLATE, file);
      // A key name may appear (docs, comments), never with a value after it.
      expect(text, rel).not.toMatch(/^\s*SOLOBRAND_[A-Z_]*KEY\s*=\s*\S/m);
      expect(text, rel).not.toMatch(/"SOLOBRAND_[A-Z_]*(KEY|TOKEN)"\s*:\s*"/);
      expect(text, rel).not.toMatch(/\bsb_\d+_[A-Za-z0-9]{16,}/);
    }
  });

  it('wrangler.jsonc has no secret in vars', () => {
    const wrangler = readFileSync(join(TEMPLATE, 'wrangler.jsonc'), 'utf8');
    const vars = /"vars"\s*:\s*\{([^}]*)\}/.exec(wrangler)?.[1] ?? '';
    expect(vars).toContain('APP_URL');
    expect(vars).not.toMatch(/KEY|TOKEN|SECRET/);
  });

  it('the kernel mounts the doors; app.json declares them public and exempt with a reason; the baseline is empty', () => {
    expect(readFileSync(join(TEMPLATE, 'app/kernel.ts'), 'utf8')).toContain('solobrandRoutes(router);');
    const spec = JSON.parse(readFileSync(join(TEMPLATE, 'app.json'), 'utf8')) as { public: { routes: string[] }; actions_exempt: Record<string, string> };
    expect(spec.public.routes).toEqual(expect.arrayContaining(['GET /.well-known/solobrand.json', 'POST /api/solobrand/actions', 'POST /mcp']));
    expect(Object.keys(spec.actions_exempt).sort()).toEqual(['DELETE /api/automations/:id', 'DELETE /mcp', 'POST /api/assistant', 'POST /api/automations', 'POST /api/automations/:id/switch', 'POST /api/automations/runs/:id/approve', 'POST /api/automations/runs/:id/decline', 'POST /api/automations/runs/:id/review', 'POST /api/solobrand/actions', 'POST /auth/oauth/authorize', 'POST /auth/oauth/connections', 'POST /auth/oauth/register', 'POST /auth/oauth/revoke', 'POST /auth/oauth/token', 'POST /mcp', 'PUT /api/automations/:id']);
    expect(JSON.parse(readFileSync(join(TEMPLATE, '.solobrand/actions-baseline.json'), 'utf8'))).toEqual({ version: 1, routes: [] });
    // Door B has no switch in the repository: it lives in the app's D1 (off when absent, so a clone is off).
    expect(readFileSync(join(TEMPLATE, 'app/routes/solobrand.ts'), 'utf8')).not.toMatch(/setMcpAudience|enabled\s*:\s*true/);
  });
});
