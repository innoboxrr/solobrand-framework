import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The frontend is the Worker's static assets; in dev, /api and /auth go to `wrangler dev`.
export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '^/auth/(?!reset-password|verify-email)': 'http://localhost:8787',
    },
  },
});
