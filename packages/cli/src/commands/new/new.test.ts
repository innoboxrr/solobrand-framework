import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { appTitle, cliVersion, defaultTemplateCandidates, fillPlaceholders, isAppName, makeNewCommand } from './index.js';

function fixtureTemplate(): string {
  const dir = tempDir('sb-template-');
  writeFiles(dir, {
    'package.json': JSON.stringify({ name: '{{app_name}}', dependencies: { '@solobrand/core': '{{framework_version}}' } }),
    'README.md': '# {{app_title}}\n',
    'app.json': '{ "app": "{{app_name}}", "models": {} }\n',
    'gitignore': 'node_modules/\n',
    'src/worker.ts': 'export default {};\n',
    'node_modules/x/index.js': 'never copied',
    '.solobrand/build/bundle.json': '{}',
    '.solobrand/manifest.json': '{"framework":"{{framework_version}}"}',
    'docs/odd.md': 'left {{not_a_value}}',
  });
  writeFileSync(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x7b, 0x7b]));
  symlinkSync('/etc/passwd', join(dir, 'passwd'));
  return dir;
}

describe('sb new', () => {
  it('copies the template, fills the placeholders and prints the next steps, running nothing', async () => {
    const cwd = tempDir();
    const template = fixtureTemplate();
    const ctx = makeCtx(cwd, ['my-shop']);
    expect(await makeNewCommand({ templates: [template], version: '1.2.3' }).run(ctx)).toBe(0);
    const app = join(cwd, 'my-shop');
    expect(JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'))).toEqual({ name: 'my-shop', dependencies: { '@solobrand/core': '1.2.3' } });
    expect(readFileSync(join(app, 'README.md'), 'utf8')).toBe('# My Shop\n');
    expect(readFileSync(join(app, '.gitignore'), 'utf8')).toBe('node_modules/\n');
    expect(readFileSync(join(app, '.solobrand/manifest.json'), 'utf8')).toContain('1.2.3');
    expect([...readFileSync(join(app, 'logo.png'))]).toEqual([0x89, 0x50, 0x00, 0x7b, 0x7b]);
    expect(existsSync(join(app, 'node_modules'))).toBe(false);
    expect(existsSync(join(app, '.solobrand/build'))).toBe(false);
    // security: a symlink in the template is never followed or recreated
    expect(existsSync(join(app, 'passwd'))).toBe(false);
    expect(ctx.text()).toContain('passwd');
    expect(ctx.text()).toContain('docs/odd.md {{not_a_value}}');
    expect(ctx.text()).toContain('cd my-shop');
    expect(ctx.out.collected['next']).toEqual(['cd my-shop', 'npm install', 'npx sb test', 'npx sb dev']);
  });

  it('refuses names that are not kebab-case (no path can sneak in) with exit 2', async () => {
    const cwd = tempDir();
    for (const bad of ['../evil', 'a/b', 'My-Shop', '-x', 'x-', 'a--b', '', '/abs', 'x'.repeat(65)]) {
      const ctx = makeCtx(cwd, bad === '' ? [] : [bad]);
      expect(await makeNewCommand({ templates: [fixtureTemplate()] }).run(ctx)).toBe(2);
    }
    expect(existsSync(join(cwd, '..', 'evil'))).toBe(false);
  });

  it('never touches an existing non-empty folder', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'shop/keep.txt': 'mine' });
    const ctx = makeCtx(cwd, ['shop']);
    expect(await makeNewCommand({ templates: [fixtureTemplate()] }).run(ctx)).toBe(1);
    expect(readFileSync(join(cwd, 'shop/keep.txt'), 'utf8')).toBe('mine');
    expect(existsSync(join(cwd, 'shop/package.json'))).toBe(false);
  });

  it('an empty existing folder is fine; --template and SOLOBRAND_TEMPLATE pick the template', async () => {
    const cwd = tempDir();
    writeFiles(cwd, {});
    const template = fixtureTemplate();
    expect(await makeNewCommand({ templates: [] }).run(makeCtx(cwd, ['a'], { template }))).toBe(0);
    expect(await makeNewCommand({ templates: [], env: { SOLOBRAND_TEMPLATE: template } }).run(makeCtx(cwd, ['b']))).toBe(0);
    expect(existsSync(join(cwd, 'b/package.json'))).toBe(true);
  });

  it('says where it looked when there is no template', async () => {
    const ctx = makeCtx(tempDir(), ['shop']);
    expect(await makeNewCommand({ templates: ['/nope/a'], env: {} }).run(ctx)).toBe(1);
    expect(ctx.text()).toContain('/nope/a');
  });

  it('the real templates/app is found from the repo and fills cleanly', async () => {
    const found = defaultTemplateCandidates().find((c) => existsSync(join(c, 'package.json')));
    expect(found).toBeDefined();
    const cwd = tempDir();
    const ctx = makeCtx(cwd, ['reservas']);
    expect(await makeNewCommand({ env: {} }).run(ctx)).toBe(0);
    expect(ctx.out.messages.filter((m) => m.level === 'warn')).toEqual([]);
    expect(JSON.parse(readFileSync(join(cwd, 'reservas/app.json'), 'utf8')).app).toBe('reservas');
  });

  it('helpers', () => {
    expect(isAppName('a1-b2')).toBe(true);
    expect(appTitle('my-big-shop')).toBe('My Big Shop');
    expect(fillPlaceholders('{{a}} {{b}}', { a: '1' })).toBe('1 {{b}}');
    expect(cliVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
