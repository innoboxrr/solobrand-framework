import type { Config } from 'tailwindcss';

// Colors are CSS variables (src/index.css) so light/dark and your brand change in one place.
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}', './node_modules/@solobrand/react/dist/**/*.js'],
  theme: {
    extend: {
      colors: {
        surface: 'rgb(var(--sb-surface) / <alpha-value>)',
        raised: 'rgb(var(--sb-raised) / <alpha-value>)',
        ink: 'rgb(var(--sb-ink) / <alpha-value>)',
        muted: 'rgb(var(--sb-muted) / <alpha-value>)',
        line: 'rgb(var(--sb-line) / <alpha-value>)',
        brand: 'rgb(var(--sb-brand) / <alpha-value>)',
      },
    },
  },
} satisfies Config;
