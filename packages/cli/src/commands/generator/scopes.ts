/**
 * `sb scopes` (P26-22-F2): the default scope of each action an assistant could use and does not see
 * yet. It only shows them; `--write` declares them in app.json, and `sb generate` brings them to the code.
 */
import { declareScopes, readSpec, type FileSystem } from '@solobrand/generator';
import type { Command } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { nodeFileSystem, posixRoot } from '../support/fs.js';
import { printFindings } from './index.js';

export function makeScopesCommand(fs?: FileSystem): Command {
  return {
    name: 'scopes',
    description: 'cli.scopes.description',
    usage: 'sb scopes [--write]',
    async run(ctx) {
      const files = fs ?? nodeFileSystem();
      const root = posixRoot(ctx.cwd);
      const spec = await readSpec(files, root);
      if (!spec.ok) {
        printFindings(ctx, spec.findings);
        return 1;
      }
      const path = `${root}/app.json`;
      const plan = declareScopes((await files.read(path)) ?? '{}');
      const write = ctx.flags['write'] === true;
      setData(ctx, { added: plan.added, aside: plan.aside, written: write && plan.added.length > 0 });
      for (const a of plan.added) ctx.out.info(`  + ${a.id}  ${a.scope}`);
      for (const a of plan.aside) ctx.out.warn(t('cli.scopes.aside', { id: a.id, reason: t(`cli.scopes.reason.${a.reason}`) }));
      if (plan.added.length === 0) {
        ctx.out.success(t('cli.scopes.nothing'));
        return 0;
      }
      if (!write) {
        ctx.out.info(t('cli.scopes.hint', { count: plan.added.length }));
        return 0;
      }
      await files.write(path, plan.text);
      ctx.out.success(t('cli.scopes.done', { count: plan.added.length }));
      return 0;
    },
  };
}
