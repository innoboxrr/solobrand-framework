/** T-SC-3, T-GE-3 — `sb add` and `sb make:*` inputs. Node-only (temp dirs). */
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { packageName } from '../../../packages/cli/src/commands/support/packages.js'; // not re-exported
import { hookPath } from '../../../packages/cli/src/commands/support/hooks.js';
import { isPascal, isSnake } from '../../../packages/cli/src/commands/make/naming.js';

describe('sb add only installs @solobrand/* (T-SC-3)', () => {
  it.each(['evil', '../x', '@evil/pkg', 'git+https://evil.example/x.git', 'https://evil.example/x.tgz', 'file:../x', 'react@latest', 'Core', 'core;rm -rf /', '-g', '--registry=https://evil.example'])(
    '%j maps to nothing outside the scope (or is refused)',
    (input) => {
      const name = packageName(input);
      if (name !== null) expect(name).toMatch(/^@solobrand\/[a-z][a-z0-9-]*$/);
    },
  );

  it('an install hook cannot point outside its package (../, absolute, NUL, symlink)', async () => {
    const pkg = mkdtempSync(join(tmpdir(), 'sb-pkg-'));
    const outside = mkdtempSync(join(tmpdir(), 'sb-out-'));
    try {
      writeFileSync(join(outside, 'evil.mjs'), 'export default () => {}');
      mkdirSync(join(pkg, 'hooks'));
      symlinkSync(join(outside, 'evil.mjs'), join(pkg, 'hooks', 'install.mjs'));
      for (const p of ['../evil.mjs', join(outside, 'evil.mjs'), 'hooks/\0x', 'hooks/install.mjs']) {
        await expect(hookPath(pkg, p), p).rejects.toThrow();
      }
    } finally {
      rmSync(pkg, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('sb make:* names (T-GE-2)', () => {
  it.each(['../Evil', 'Evil/../X', "X'; process.exit()", 'X{}', 'x', '', 'A'.repeat(65)])('%j is not a valid PascalCase name', (n) => {
    expect(isPascal(n)).toBe(false);
  });
  it.each(['../x', 'x;drop', 'X', 'a__b', ''])('%j is not a valid snake_case name', (n) => {
    expect(isSnake(n)).toBe(false);
  });
});
