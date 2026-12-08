import type { Config } from 'tailwindcss';

// Colors are CSS variables (src/index.css) so light/dark and your brand change in one place.
export default {
  // One dark-mode switch for the app and the kit: data-theme on <html> (src/theme.ts).
  darkMode: ['selector', '[data-theme="dark"]'],
  // Relative to this file: `sb build` runs Vite from the app root, not from web/. Plugins and
  // themes bring their own screens (plugins/<id>/web, themes/<id>/web): their classes count too.
  content: {
    relative: true,
    files: ['./index.html', './src/**/*.{ts,tsx}', '../plugins/*/web/**/*.{ts,tsx}', '../themes/*/web/**/*.{ts,tsx}', '../node_modules/@solobrand/react/dist/**/*.js'],
  },
  // The kit's component classes sit in Tailwind's components layer (src/index.css), where unused
  // classes are dropped; several are built at runtime (`sb-btn--${variant}`), so keep them all.
  safelist: [{ pattern: /^sb-/ }],
  theme: {
    extend: {
      colors: {
        surface: 'rgb(var(--app-surface) / <alpha-value>)',
        raised: 'rgb(var(--app-raised) / <alpha-value>)',
        ink: 'rgb(var(--app-ink) / <alpha-value>)',
        muted: 'rgb(var(--app-muted) / <alpha-value>)',
        line: 'rgb(var(--app-line) / <alpha-value>)',
        brand: 'rgb(var(--app-brand) / <alpha-value>)',
      },
    },
  },
} satisfies Config;
