import type { Command } from '../../index.js';
import { buildApp, BundleError, translate } from '../../bundle/index.js';

/** `sb build [--entry <file>]`: writes the deploy bundle to `.solobrand/build/`. */
export const buildCommand: Command = {
  name: 'build',
  description: 'cli.build.description',
  usage: 'sb build [--entry src/worker.ts] [--worker-sha256 <hex>] [--preview]',
  async run(ctx) {
    const entry = typeof ctx.flags['entry'] === 'string' ? ctx.flags['entry'] : undefined;
    // P24-240: a trusted build passes the approved worker's hash; a bare flag is a mistake, not "off".
    const sha = ctx.flags['worker-sha256'];
    try {
      if (sha === true) throw new BundleError('cli.build.worker_sha256_invalid', { value: '' });
      const { bundle } = await buildApp({ cwd: ctx.cwd, ...(entry === undefined ? {} : { entry }), ...(typeof sha === 'string' ? { workerSha256: sha } : {}), ...(ctx.flags['preview'] === true ? { preview: true } : {}) });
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
