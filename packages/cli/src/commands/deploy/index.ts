import type { Command } from '../../index.js';
import { BundleError, deployApp, redact, translate } from '../../bundle/index.js';

export interface DeployCommandDeps {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof fetch;
}

/** The deploy command, with env/fetch injectable for tests. */
export function makeDeployCommand(deps: DeployCommandDeps = {}): Command {
  return {
    name: 'deploy',
    description: 'cli.deploy.description',
    usage: 'SOLOBRAND_API_URL=… SOLOBRAND_DEPLOY_TOKEN=… sb deploy',
    async run(ctx) {
      const env = deps.env ?? process.env;
      const token = env['SOLOBRAND_DEPLOY_TOKEN'] ?? '';
      try {
        ctx.out.info(translate('cli.deploy.uploading'));
        const result = await deployApp(deps.fetch ? { cwd: ctx.cwd, env, fetch: deps.fetch } : { cwd: ctx.cwd, env });
        ctx.out.success(translate('cli.deploy.done', { version: result.version, url: result.url }));
        return 0;
      } catch (e) {
        if (e instanceof BundleError) {
          ctx.out.error(redact(e.translated(), token));
          return 1;
        }
        throw e;
      }
    },
  };
}

/** `sb deploy`: uploads `.solobrand/build/` to SoloBrand. */
export const deployCommand: Command = makeDeployCommand();
