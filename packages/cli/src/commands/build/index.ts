import type { Command } from '../../index.js';
import { buildApp, BundleError, translate } from '../../bundle/index.js';

/** `sb build [--entry <file>]`: writes the deploy bundle to `.solobrand/build/`. */
export const buildCommand: Command = {
  name: 'build',
  description: 'cli.build.description',
  usage: 'sb build [--entry src/worker.ts]',
  async run(ctx) {
    const entry = typeof ctx.flags['entry'] === 'string' ? ctx.flags['entry'] : undefined;
    try {
      const { bundle } = await buildApp(entry === undefined ? { cwd: ctx.cwd } : { cwd: ctx.cwd, entry });
      ctx.out.success(
        translate('cli.build.done', {
          dir: '.solobrand/build',
          modules: bundle.modules.length,
          assets: bundle.assets ? Object.keys(bundle.assets.manifest).length : 0,
          migrations: bundle.migrations.length,
        }),
      );
      return 0;
    } catch (e) {
      if (e instanceof BundleError) {
        ctx.out.error(e.translated());
        return 1;
      }
      throw e;
    }
  },
};
