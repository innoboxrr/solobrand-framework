import { fileURLToPath } from 'node:url';

// The config path is explicit: `sb build` runs Vite from the app root, not from web/.
export default {
  plugins: {
    tailwindcss: { config: fileURLToPath(new URL('./tailwind.config.ts', import.meta.url)) },
    autoprefixer: {},
  },
};
