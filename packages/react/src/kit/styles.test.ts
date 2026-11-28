import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const stylesDir = join(here, '../../styles');
const theme = readFileSync(join(stylesDir, 'theme.css'), 'utf8');
const kit = readFileSync(join(stylesDir, 'kit.css'), 'utf8');
const tailwind = readFileSync(join(stylesDir, 'tailwind.css'), 'utf8');
const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(|(?<![\w-])(?:white|black|red|blue|green|gray|grey)(?![\w-])/i;

function declared(css: string): Set<string> {
  return new Set(Array.from(css.matchAll(/(--sb-[\w-]+)\s*:/g), (m) => m[1] as string));
}
function used(css: string): Set<string> {
  return new Set(Array.from(css.matchAll(/var\((--sb-[\w-]+)/g), (m) => m[1] as string));
}

describe('theme tokens', () => {
  it('every token kit.css and tailwind.css read is declared in theme.css', () => {
    const tokens = declared(theme);
    const missing = [...used(kit), ...used(tailwind)].filter((v) => !tokens.has(v));
    expect(missing).toEqual([]);
  });

  it('every color token has a light and a dark value (light-dark)', () => {
    const colorLines = theme.split('\n').filter((l) => /^\s*--sb-[\w-]+\s*:/.test(l) && COLOR.test(l));
    expect(colorLines.length).toBeGreaterThan(20);
    for (const line of colorLines) expect(line).toMatch(/light-dark\(/);
  });

  it('follows prefers-color-scheme by default and data-theme overrides it', () => {
    expect(theme).toMatch(/:root\s*{\s*color-scheme:\s*light dark;/);
    expect(theme).toMatch(/\[data-theme='light'\]\s*{\s*color-scheme:\s*light;/);
    expect(theme).toMatch(/\[data-theme='dark'\]\s*{\s*color-scheme:\s*dark;/);
  });

  it('kit.css hard-codes no colors (tokens only) and sits in @layer components', () => {
    const offenders = kit
      .split('\n')
      .filter((l) => !l.trim().startsWith('/*') && !l.trim().startsWith('*'))
      .filter((l) => COLOR.test(l.replace(/var\(--sb-[\w-]+\)/g, '')));
    expect(offenders).toEqual([]);
    expect(kit).toMatch(/@layer components\s*{/);
  });

  it('components hard-code no colors or inline color styles', () => {
    const sources = readdirSync(here).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.'));
    expect(sources.length).toBeGreaterThan(10);
    for (const file of sources) {
      const src = readFileSync(join(here, file), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      expect({ file, hit: COLOR.test(src.replace(/stroke="currentColor"/g, '')) }).toEqual({ file, hit: false });
    }
  });
});
