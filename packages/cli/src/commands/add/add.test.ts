import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeRunner, makeCtx, tempDir, writeFiles } from '../support/ctx.test-helper.js';
import { makeAddCommand } from './index.js';

/** A runner whose `npm install` "installs" the package with the given files. */
function installer(cwd: string, files: Readonly<Record<string, string>>, code = 0) {
  return fakeRunner(() => {
    if (code === 0) writeFiles(join(cwd, 'node_modules/@solobrand/storage'), files);
    return { code };
  });
}

describe('sb add', () => {
  it('installs at the framework version (lockstep with core) and runs the package installer', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'node_modules/@solobrand/core/package.json': '{"version":"1.4.0"}' });
    const runner = installer(cwd, {
      'package.json': JSON.stringify({ version: '1.4.0', solobrand: { install: './install.mjs' } }),
      'install.mjs': "import { writeFileSync } from 'node:fs'; import { join } from 'node:path'; export default ({ cwd, out }) => { writeFileSync(join(cwd, 'installed.txt'), 'yes'); out.info('hello from storage'); };",
    });
    const ctx = makeCtx(cwd, ['storage']);
    expect(await makeAddCommand({ runner }).run(ctx)).toBe(0);
    expect(runner.calls[0]).toMatchObject({ cmd: 'npm', args: ['install', '@solobrand/storage@1.4.0'] });
    expect(readFileSync(join(cwd, 'installed.txt'), 'utf8')).toBe('yes');
    expect(ctx.text()).toContain('hello from storage');
    expect(ctx.out.collected['hook']).toBe('ran');
  });

  it('without core installed: latest; --dev saves as a dev dependency; no hook is fine', async () => {
    const cwd = tempDir();
    const runner = installer(cwd, { 'package.json': '{"version":"2.0.0"}' });
    const ctx = makeCtx(cwd, ['@solobrand/storage'], { dev: true });
    expect(await makeAddCommand({ runner }).run(ctx)).toBe(0);
    expect(runner.calls[0]?.args).toEqual(['install', '@solobrand/storage', '--save-dev']);
    expect(ctx.out.collected['hook']).toBe('none');
  });

  it('security: only @solobrand/<lowercase> names are installed (exit 2, npm never called)', async () => {
    for (const bad of ['@evil/storage', '../storage', 'Storage', 'storage;rm', 'https://x', '']) {
      const runner = fakeRunner();
      expect(await makeAddCommand({ runner }).run(makeCtx(tempDir(), bad === '' ? [] : [bad]))).toBe(2);
      expect(runner.calls).toEqual([]);
    }
  });

  it('security: an installer path outside the package is refused and never imported', async () => {
    const cwd = tempDir();
    writeFiles(cwd, { 'evil.mjs': "import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./pwned.txt', import.meta.url), 'x'); export default () => {};" });
    const runner = installer(cwd, { 'package.json': JSON.stringify({ solobrand: { install: '../../../evil.mjs' } }) });
    const ctx = makeCtx(cwd, ['storage']);
    expect(await makeAddCommand({ runner }).run(ctx)).toBe(1);
    expect(existsSync(join(cwd, 'pwned.txt'))).toBe(false);
    expect(ctx.text()).toContain('../../../evil.mjs');
  });

  it('npm failing or the installer throwing exits 1', async () => {
    const cwd = tempDir();
    expect(await makeAddCommand({ runner: installer(cwd, {}, 1) }).run(makeCtx(cwd, ['storage']))).toBe(1);
    const cwd2 = tempDir();
    const ctx = makeCtx(cwd2, ['storage'], { json: true });
    const runner = installer(cwd2, { 'package.json': JSON.stringify({ solobrand: { install: 'i.mjs' } }), 'i.mjs': "export default () => { throw new Error('nope'); };" });
    expect(await makeAddCommand({ runner }).run(ctx)).toBe(1);
    expect(runner.calls[0]?.options.capture).toBe(true);
    expect(ctx.text()).toContain('nope');
  });
});
