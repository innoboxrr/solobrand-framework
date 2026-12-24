import { realpath } from 'node:fs/promises';
import type { InlineConfig } from 'vite';
import { BundleError } from './messages.js';
import { recoverPlugin } from './recover.js';

/** Builds `webDir` with Vite into `outDir`. Uses the app's vite.config if it has one. */
export type WebBuilder = (webDir: string, outDir: string) => Promise<void>;

/**
 * A WebBuilder over Vite's `build()`. The app's own vite.config applies; `outDir`
 * (always the bundle's `assets/`), `emptyOutDir` and `mode` are forced; `overrides`
 * is merged on top; every page gets `sb-recover.js` (P24-310) (e.g. `resolve.alias` in tests).
 */
export function createViteBuilder(overrides: InlineConfig = {}): WebBuilder {
  return async (webDir, outDir) => {
    try {
      const { build, mergeConfig } = await import('vite');
      // The root goes in as its real path. Vite resolves `index.html` through realpath and names
      // the emitted page relative to `root`: on Windows a root spelled with an 8.3 short name
      // (`C:\Users\RUNNER~1\...`, what os.tmpdir() returns on GitHub's runners, or a cwd typed
      // that way) yields `../../runneradmin/.../index.html`, and Rollup refuses the build.
      const forced: InlineConfig = {
        root: await realpath(webDir),
        logLevel: 'silent',
        mode: 'production',
        build: { outDir, emptyOutDir: true },
        plugins: [recoverPlugin()],
      };
      await build(mergeConfig(forced, overrides) as InlineConfig);
    } catch (e) {
      throw new BundleError('cli.build.web_failed', { detail: e instanceof Error ? e.message : String(e) });
    }
  };
}

export const viteBuilder: WebBuilder = createViteBuilder();
