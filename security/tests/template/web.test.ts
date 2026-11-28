/** The template's frontend (templates/app/web) as `sb new` leaves it: AUD-11, AUD-12, AUD-16. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(fileURLToPath(new URL(`../../../templates/app/${p}`, import.meta.url).href), 'utf8');

describe('sign-out in the app layout (AUD-12)', () => {
  const layout = read('web/src/layouts/AppLayout.tsx');

  it('never drops a failed logout on the floor: the error is handled and shown', () => {
    expect(layout).not.toMatch(/void\s+logout\(\)/);
    expect(layout).toMatch(/logout\(\)\s*\.catch\(/);
    expect(layout).toMatch(/web\.nav\.logout_failed/);
  });

  it('the failure text exists in es and en', () => {
    for (const locale of ['es', 'en']) {
      const catalog = JSON.parse(read(`lang/${locale}.json`)) as Record<string, string>;
      expect(catalog['web.nav.logout_failed'], locale).toBeTruthy();
    }
  });
});

describe('the kit styles reach every page (AUD-11)', () => {
  const main = read('web/src/main.tsx');
  const css = read('web/src/index.css');
  const tailwind = read('web/tailwind.config.ts');
  const theme = read('web/src/theme.ts');

  it('the entry imports the kit tokens and components, ahead of Tailwind', () => {
    expect(main).toMatch(/import '\.\/index\.css';/);
    const themeAt = css.indexOf("@import '@solobrand/react/styles/theme.css';");
    const kitAt = css.indexOf("@import '@solobrand/react/styles/kit.css';");
    expect(themeAt).toBeGreaterThanOrEqual(0);
    expect(kitAt).toBeGreaterThan(themeAt);
    expect(kitAt).toBeLessThan(css.indexOf('@tailwind base;'));
  });

  it('the app never redefines a kit token (its own are --app-*)', () => {
    expect(css).not.toMatch(/--sb-[\w-]+\s*:/);
    expect(css).toMatch(/--app-surface\s*:/);
    expect(tailwind).not.toMatch(/var\(--sb-/);
    // The kit's runtime-built classes (sb-btn--${variant}) survive Tailwind's purge.
    expect(tailwind).toMatch(/safelist:\s*\[\{\s*pattern:\s*\/\^sb-\/\s*\}\]/);
  });

  it('one dark-mode switch: data-theme on <html>, the kit\'s, for the app tokens, Tailwind and the toggle', () => {
    expect(tailwind).toMatch(/darkMode:\s*\['selector',\s*'\[data-theme="dark"\]'\]/);
    expect(css).toMatch(/:root\[data-theme='dark'\]/);
    expect(css).not.toMatch(/\.dark\b/);
    expect(theme).toMatch(/dataset\['theme'\]/);
    expect(theme).not.toMatch(/classList/);
  });
});

describe('one locale for the page (AUD-16)', () => {
  const app = read('web/src/App.tsx');
  const html = read('web/index.html');

  it('the kit I18nProvider gets the app locale; <html lang> is not hard-coded', () => {
    expect(app).toMatch(/const locale = useLocale\(\);/);
    expect(app).toMatch(/<I18nProvider locale=\{locale\}>/);
    expect(html).not.toMatch(/<html[^>]*\blang=/);
  });

  it('the generated API client sends the same locale (Accept-Language)', () => {
    expect(read('web/src/modules/support.ts')).toMatch(/createApiClient\('', \{ locale: currentLocale \}\)/);
  });
});
