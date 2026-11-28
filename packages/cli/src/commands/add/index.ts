/**
 * `sb add <package>`: `npm install @solobrand/<package>` at the framework's
 * version (lockstep with the installed @solobrand/core), then the package's
 * optional installer (`solobrand.install` in its package.json).
 */
import type { Command } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { HookError, loadHook } from '../support/hooks.js';
import { installedPackage, installedVersion, packageName, solobrandField } from '../support/packages.js';
import { nodeRunner, tail, type Runner } from '../support/process.js';

export interface AddDeps {
  readonly runner?: Runner;
}

export function hookErrorText(e: HookError, pkg: string): string {
  return t(`cli.hook.${e.reason}`, { path: e.path, package: pkg });
}

export function makeAddCommand(deps: AddDeps = {}): Command {
  return {
    name: 'add',
    description: 'cli.add.description',
    usage: 'sb add <package> [--dev]',
    async run(ctx) {
      const input = ctx.args[0];
      const name = input === undefined ? null : packageName(input);
      if (name === null) {
        ctx.out.error(t('cli.add.bad_name', { name: input ?? '' }));
        return 2;
      }
      const version = await installedVersion(ctx.cwd, '@solobrand/core');
      const spec = version === null ? name : `${name}@${version}`;
      const dev = ctx.flags['dev'] === true;
      ctx.out.info(t('cli.add.installing', { spec }));
      const capture = ctx.flags['json'] === true;
      const r = await (deps.runner ?? nodeRunner)('npm', ['install', spec, ...(dev ? ['--save-dev'] : [])], { cwd: ctx.cwd, capture });
      if (r.code !== 0) {
        ctx.out.error(t('cli.add.install_failed', { spec, code: r.code }));
        setData(ctx, { package: name, spec, installed: false, stderr: tail(r.stderr) });
        return 1;
      }
      const pkg = await installedPackage(ctx.cwd, name);
      const hook = pkg === null ? undefined : solobrandField(pkg.json)['install'];
      let ranHook = false;
      if (pkg !== null && typeof hook === 'string') {
        try {
          const fn = await loadHook(pkg.dir, hook);
          ctx.out.info(t('cli.add.running_hook', { package: name }));
          await fn({ cwd: ctx.cwd, out: ctx.out, flags: ctx.flags, version: version ?? null });
          ranHook = true;
        } catch (e) {
          ctx.out.error(e instanceof HookError ? hookErrorText(e, name) : t('cli.add.hook_failed', { package: name, detail: e instanceof Error ? e.message : String(e) }));
          setData(ctx, { package: name, spec, installed: true, hook: 'failed' });
          return 1;
        }
      }
      ctx.out.success(t('cli.add.done', { package: name }));
      setData(ctx, { package: name, spec, installed: true, hook: ranHook ? 'ran' : 'none' });
      return 0;
    },
  };
}

export const addCommand: Command = makeAddCommand();
