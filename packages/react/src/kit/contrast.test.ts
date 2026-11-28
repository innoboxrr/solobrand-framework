/**
 * WCAG 2.1 AA contrast over the theme tokens, computed from theme.css itself (AUD-19): every
 * `light-dark(oklch(…), oklch(…))` pair the kit puts together is checked in BOTH schemes.
 * Text ≥ 4.5:1 (1.4.3); a control's border, the only thing that shows where an input is,
 * ≥ 3:1 (1.4.11).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const theme = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../styles/theme.css'), 'utf8');

type Scheme = 'light' | 'dark';
type Oklch = readonly [number, number, number];

const OKLCH = /oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)/;

function tokens(css: string): Map<string, Record<Scheme, Oklch>> {
  const out = new Map<string, Record<Scheme, Oklch>>();
  for (const m of css.matchAll(/(--sb-[\w-]+)\s*:\s*light-dark\((oklch\([^)]*\)),\s*(oklch\([^)]*\))\)/g)) {
    // Translucent tokens (focus ring, overlay) have no contrast of their own: skipped.
    const parse = (s: string): Oklch | null => {
      const p = OKLCH.exec(s);
      return p === null ? null : [Number(p[1]), Number(p[2]), Number(p[3])];
    };
    const light = parse(m[2] as string);
    const dark = parse(m[3] as string);
    if (light !== null && dark !== null) out.set(m[1] as string, { light, dark });
  }
  return out;
}

/** OKLCH → linear sRGB (Björn Ottosson's matrices) → WCAG relative luminance. */
function luminance([L, C, H]: Oklch): number {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (x: number): number => Math.min(1, Math.max(0, x));
  const r = clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  const g = clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  const bl = clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

function contrast(x: Oklch, y: Oklch): number {
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const all = tokens(theme);
const token = (name: string): Record<Scheme, Oklch> => {
  const t = all.get(name);
  if (t === undefined) throw new Error(`${name} is not a light-dark(oklch, oklch) token in theme.css`);
  return t;
};

const SURFACES = ['--sb-bg', '--sb-surface', '--sb-surface-muted'];

/** [foreground, background, minimum]. */
const PAIRS: ReadonlyArray<readonly [string, string, number]> = [
  // Text on every surface.
  ...['--sb-fg', '--sb-fg-muted', '--sb-fg-subtle'].flatMap((fg) => SURFACES.map((bg) => [fg, bg, 4.5] as const)),
  // Input / secondary-button borders on every surface (non-text UI, 1.4.11).
  ...SURFACES.map((bg) => ['--sb-border-strong', bg, 3] as const),
  // Filled and soft colors with their text.
  ['--sb-primary-fg', '--sb-primary', 4.5],
  ['--sb-primary-fg', '--sb-primary-hover', 4.5],
  ['--sb-danger-fg', '--sb-danger', 4.5],
  ['--sb-danger-fg', '--sb-danger-hover', 4.5],
  ['--sb-primary-soft-fg', '--sb-primary-soft', 4.5],
  ['--sb-danger-soft-fg', '--sb-danger-soft', 4.5],
  ['--sb-success-soft-fg', '--sb-success-soft', 4.5],
  ['--sb-warning-soft-fg', '--sb-warning-soft', 4.5],
  ['--sb-info-soft-fg', '--sb-info-soft', 4.5],
  // Links and the error text on a surface.
  ['--sb-primary', '--sb-surface', 4.5],
  ['--sb-danger', '--sb-surface', 4.5],
];

describe('theme contrast (WCAG 2.1 AA, light and dark)', () => {
  it('the math is right: white on black is 21:1, a color on itself 1:1', () => {
    expect(contrast([1, 0, 0], [0, 0, 0])).toBeCloseTo(21, 1);
    expect(contrast([0.5, 0.1, 30], [0.5, 0.1, 30])).toBeCloseTo(1, 5);
  });

  it.each(PAIRS.flatMap(([fg, bg, min]) => (['light', 'dark'] as const).map((scheme) => [fg, bg, scheme, min] as const)))(
    '%s on %s (%s) ≥ %d:1',
    (fg, bg, scheme, min) => {
      expect(contrast(token(fg)[scheme], token(bg)[scheme])).toBeGreaterThanOrEqual(min);
    },
  );
});
