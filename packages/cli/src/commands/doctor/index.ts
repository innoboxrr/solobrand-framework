/**
 * `sb doctor`: is this app healthy? Node, wrangler, @solobrand/* versions in
 * lockstep, app.json, the manifest (sb verify), and secrets kept out of git
 * and out of wrangler.jsonc. Exit 1 when any check fails (warnings do not).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MANIFEST_PATH, readSpec, verify } from '@solobrand/generator';
import type { Command, CommandContext } from '../../index.js';
import { setData } from '../../output/index.js';
import { t, type CliMessageKey } from '../../output/messages.js';
import { nodeFileSystem, posixRoot } from '../support/fs.js';
import { declaredPackages, installedVersion, readJson } from '../support/packages.js';
import { localBin } from '../support/process.js';

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface DoctorCheck {
  readonly id: string;
  readonly status: CheckStatus;
  readonly message: string;
}

export interface DoctorDeps {
  readonly nodeVersion?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly resolve?: (cwd: string, tool: string) => string | null;
}

/** Names that look like secrets: they belong in .dev.vars / `wrangler secret`, never in wrangler.jsonc. */
const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|_KEY$/i;

/** Keys of the `vars` object in wrangler.jsonc (comments stripped, best effort). */
export function wranglerVars(text: string): string[] {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/[^\n]*/g, '$1');
  const block = /"vars"\s*:\s*\{([^}]*)\}/.exec(clean)?.[1];
  if (block === undefined) return [];
  return [...block.matchAll(/"([^"]+)"\s*:/g)].map((m) => m[1] ?? '');
}

/** Whether a .gitignore line set ignores `.dev.vars`. */
export function ignores(gitignore: string, file: string): boolean {
  return gitignore
    .split('\n')
    .map((l) => l.trim())
    .some((l) => l === file || l === `/${file}` || l === `${file}*` || l === '.dev.vars*' || l === '*.vars');
}

export async function runChecks(ctx: CommandContext, deps: DoctorDeps = {}): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const add = (id: string, status: CheckStatus, key: CliMessageKey, params: Readonly<Record<string, string | number>> = {}) => checks.push({ id, status, message: t(key, params) });
  const env = deps.env ?? process.env;

  const node = deps.nodeVersion ?? process.versions.node;
  const major = Number(node.split('.')[0]);
  add('node', major >= 22 ? 'ok' : 'fail', major >= 22 ? 'cli.doctor.node_ok' : 'cli.doctor.node_old', { version: node });

  const pkg = await readJson(join(ctx.cwd, 'package.json'));
  if (pkg === null) {
    add('app', 'fail', 'cli.app.no_package_json');
    return checks;
  }

  const wrangler = (deps.resolve ?? localBin)(ctx.cwd, 'wrangler');
  add('wrangler', wrangler === null ? 'warn' : 'ok', wrangler === null ? 'cli.doctor.wrangler_missing' : 'cli.doctor.wrangler_ok');

  const declared = declaredPackages(pkg);
  const versions = new Map<string, string | null>();
  for (const d of declared) versions.set(d.name, await installedVersion(ctx.cwd, d.name));
  const missing = [...versions].filter(([, v]) => v === null).map(([n]) => n);
  const distinct = new Set([...versions.values()].filter((v): v is string => v !== null));
  if (declared.length === 0) add('versions', 'warn', 'cli.doctor.no_framework');
  else if (missing.length > 0) add('versions', 'fail', 'cli.doctor.not_installed', { list: missing.join(', ') });
  else if (distinct.size > 1) add('versions', 'fail', 'cli.doctor.mixed_versions', { list: [...versions].map(([n, v]) => `${n}@${v ?? '-'}`).join(', ') });
  else add('versions', 'ok', 'cli.doctor.versions_ok', { version: [...distinct][0] ?? '-', count: declared.length });

  const fs = nodeFileSystem();
  const root = posixRoot(ctx.cwd);
  if (!existsSync(join(ctx.cwd, 'app.json'))) {
    add('app.json', 'warn', 'cli.doctor.no_spec');
  } else {
    const spec = await readSpec(fs, root);
    add('app.json', spec.ok ? 'ok' : 'fail', spec.ok ? 'cli.doctor.spec_ok' : 'cli.doctor.spec_invalid', { count: spec.ok ? 0 : spec.findings.length });
    if (spec.ok) {
      if (!existsSync(join(ctx.cwd, MANIFEST_PATH))) add('manifest', 'fail', 'cli.doctor.no_manifest');
      else {
        const findings = (await verify(fs, root)).filter((f) => f.advisory !== true); // an advisory never fails
        add('manifest', findings.length === 0 ? 'ok' : 'fail', findings.length === 0 ? 'cli.doctor.manifest_ok' : 'cli.doctor.manifest_findings', { count: findings.length });
      }
    }
  }

  if (existsSync(join(ctx.cwd, '.dev.vars'))) {
    let gi = '';
    try {
      gi = await readFile(join(ctx.cwd, '.gitignore'), 'utf8');
    } catch {
      /* none */
    }
    add('secrets.dev_vars', ignores(gi, '.dev.vars') ? 'ok' : 'fail', ignores(gi, '.dev.vars') ? 'cli.doctor.dev_vars_ignored' : 'cli.doctor.dev_vars_not_ignored');
  }
  let wranglerText = '';
  try {
    wranglerText = await readFile(join(ctx.cwd, 'wrangler.jsonc'), 'utf8');
  } catch {
    /* none */
  }
  const leaked = wranglerVars(wranglerText).filter((k) => SECRET_NAME.test(k));
  add('secrets.wrangler', leaked.length === 0 ? 'ok' : 'fail', leaked.length === 0 ? 'cli.doctor.vars_ok' : 'cli.doctor.vars_secret', { list: leaked.join(', ') });

  // Only `sb deploy` reads it, and an app on SoloBrand deploys with a push: its absence is not a
  // problem to report (P24-177). When it is set, doctor says so.
  const token = env['SOLOBRAND_DEPLOY_TOKEN'];
  if (token !== undefined && token !== '') add('deploy_token', 'ok', 'cli.doctor.token_ok');
  return checks;
}

export function makeDoctorCommand(deps: DoctorDeps = {}): Command {
  return {
    name: 'doctor',
    description: 'cli.doctor.description',
    usage: 'sb doctor',
    async run(ctx) {
      const checks = await runChecks(ctx, deps);
      for (const c of checks) {
        if (c.status === 'ok') ctx.out.success(c.message);
        else if (c.status === 'warn') ctx.out.warn(c.message);
        else ctx.out.error(c.message);
      }
      const failed = checks.filter((c) => c.status === 'fail').length;
      setData(ctx, { checks });
      if (failed > 0) {
        ctx.out.error(t('cli.doctor.failed', { count: failed }));
        return 1;
      }
      ctx.out.success(t('cli.doctor.healthy'));
      return 0;
    },
  };
}

export const doctorCommand: Command = makeDoctorCommand();
