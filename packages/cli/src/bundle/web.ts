import type { InlineConfig } from 'vite';
import { BundleError } from './messages.js';

/** Builds `webDir` with Vite into `outDir`. Uses the app's vite.config if it has one. */
export type WebBuilder = (webDir: string, outDir: string) => Promise<void>;

/**
 * A WebBuilder over Vite's `build()`. The app's own vite.config applies; `outDir`
 * (always the bundle's `assets/`), `emptyOutDir` and `mode` are forced; `overrides`
 * is merged on top (e.g. `resolve.alias` in tests).
 */
export function createViteBuilder(overrides: InlineConfig = {}): WebBuilder {
  return async (webDir, outDir) => {
    try {
      const { build, mergeConfig } = await import('vite');
      const forced: InlineConfig = {
        root: webDir,
        logLevel: 'silent',
        mode: 'production',
        build: { outDir, emptyOutDir: true },
      };
      await build(mergeConfig(forced, overrides) as InlineConfig);
    } catch (e) {
      throw new BundleError('cli.build.web_failed', { detail: e instanceof Error ? e.message : String(e) });
    }
  };
}

export const viteBuilder: WebBuilder = createViteBuilder();
