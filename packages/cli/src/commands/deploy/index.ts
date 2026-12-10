import type { Command } from '../../index.js';
import { translate } from '../../bundle/index.js';

/**
 * `sb deploy` uploads nothing (0.1.49): SoloBrand deploys an app itself, when someone pushes to main
 * (once its checks pass) or deploys from the Studio. One way only, so the command says so and fails:
 * a script that still calls it must not read a deploy that never happened as a success.
 */
export const deployCommand: Command = {
  name: 'deploy',
  description: 'cli.deploy.description',
  usage: 'sb deploy',
  run(ctx) {
    ctx.out.error(translate('cli.deploy.by_solobrand'));
    return Promise.resolve(1);
  },
};
