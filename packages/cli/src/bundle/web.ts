import { BundleError } from './messages.js';

/** Builds `webDir` with Vite into `outDir`. Uses the app's vite.config if it has one. */
export type WebBuilder = (webDir: string, outDir: string) => Promise<void>;

export const viteBuilder: WebBuilder = async (webDir, outDir) => {
  try {
    const { build } = await import('vite');
    await build({
      root: webDir,
      logLevel: 'silent',
      mode: 'production',
      build: { outDir, emptyOutDir: true, sourcemap: false },
    });
  } catch (e) {
    throw new BundleError('cli.build.web_failed', { detail: e instanceof Error ? e.message : String(e) });
  }
};
