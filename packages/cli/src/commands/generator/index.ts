/**
 * `sb generate` (alias `sb import`), `sb verify`, `sb guard`, `sb audit`, `sb fix`:
 * the generator (@solobrand/generator) on the app's real files.
 * Findings print as `path:line  message  [kind]`; any finding exits 1.
 */
import { GENERATOR_VERSION, adopt, resolve, audit, composeAppPlugins, fix, generate, generatorMessages, guard, readSpec, renderMessage, verify, type AppSpec, type CheckFinding, type EngineReport, type FileSystem, type Finding, type GeneratorMessageKey } from '@solobrand/generator';
import type { Command, CommandContext } from '../../index.js';
import { setData } from '../../output/index.js';
import { locale, t } from '../../output/messages.js';
import { nodeFileSystem, OutsideRootError, posixRoot } from '../support/fs.js';
import { countAppPlugins, pluginFindingText, verifyAppPlugins } from '../verify/plugins.js';
import { cliVersion } from '../new/index.js';
import { makeEditCommand, makeHuecosCommand } from './huecos.js';
import { makeScopesCommand } from './scopes.js';
import { pruneObsolete, readPending, terminalConfirm, writePending } from './prune.js';

function isGeneratorKey(key: string): key is GeneratorMessageKey {
  return key in generatorMessages.en;
}

/** The finding in the terminal's language when the generator has it translated. */
export function findingText(f: Finding | CheckFinding): string {
  const key = 'messageKey' in f ? f.messageKey : undefined;
  const params = 'params' in f ? f.params : {};
  const message = key !== undefined && isGeneratorKey(key) && locale() !== 'en' ? renderMessage(key, params, locale()) : f.message;
  return `${f.path}${f.line !== undefined ? `:${f.line}` : ''}  ${message}  [${f.kind}]`;
}

export function printFindings(ctx: CommandContext, findings: readonly Finding[]): void {
  for (const f of findings) {
    if (f.advisory === true) ctx.out.warn(findingText(f));
    else ctx.out.error(findingText(f));
  }
}

/** What fails a check: every finding except an advisory (what the check could not judge). */
const blocking = (findings: readonly Finding[]): Finding[] => findings.filter((f) => f.advisory !== true);

const json = (findings: readonly Finding[]) => findings.map((f) => ({ kind: f.kind, path: f.path, line: f.line ?? null, message: f.message, ...(f.advisory === true ? { advisory: true } : {}) }));

export interface GenerateOutcome {
  readonly code: number;
  readonly report: EngineReport | null;
}

/**
 * generate on an app root, printing as it goes (shared with `sb upgrade`). Files app.json no longer
 * produces are deleted only with a yes: `--prune`, or `confirm` (the terminal's question) answering
 * yes; each is copied to `.solobrand/orphans/` first (P24-67).
 */
export async function runGenerate(ctx: CommandContext, fs: FileSystem = nodeFileSystem(), confirm: ((question: string) => Promise<boolean>) | null = null): Promise<GenerateOutcome> {
  const root = posixRoot(ctx.cwd);
  const dryRun = ctx.flags['dry-run'] === true;
  const force = ctx.flags['force'] === true;
  const prune = ctx.flags['prune'] === true;
  let spec = await readSpec(fs, root);
  // `--plugins` needs only the app's name: a new app with no model yet installs plugins too.
  if (!spec.ok && ctx.flags['plugins'] === true && spec.findings.every((f) => f.messageKey === 'generator.spec.no_models')) {
    spec = { ok: true, spec: JSON.parse((await fs.read(`${root}/app.json`)) ?? '{}') as AppSpec };
  }
  if (!spec.ok) {
    printFindings(ctx, spec.findings);
    ctx.out.error(t('cli.generate.spec_invalid', { count: spec.findings.length }));
    setData(ctx, { findings: json(spec.findings) });
    return { code: 1, report: null };
  }
  // `--plugins`: only the plugin composition and its manifest entries (SoloBrand's marketplace
  // runs it after copying a plugin in; P24-116). Nothing else is written, nothing is pruned.
  if (ctx.flags['plugins'] === true) {
    try {
      const composed = await composeAppPlugins(spec.spec, fs, { root, dryRun });
      for (const p of composed.written) ctx.out.info(`  ${dryRun ? '~' : '+'} ${p}`);
      ctx.out.success(t('cli.generate.plugins_done', { written: composed.written.length, unchanged: composed.unchanged.length }));
      setData(ctx, { dryRun, written: composed.written, unchanged: composed.unchanged });
      return { code: 0, report: null };
    } catch (e) {
      if (!(e instanceof OutsideRootError)) throw e;
      ctx.out.error(t('cli.generate.outside_root', { path: e.path }));
      return { code: 1, report: null };
    }
  }
  let report: EngineReport;
  try {
    report = await generate(spec.spec, fs, { root, dryRun, force });
  } catch (e) {
    if (!(e instanceof OutsideRootError)) throw e;
    ctx.out.error(t('cli.generate.outside_root', { path: e.path }));
    return { code: 1, report: null };
  }
  if (report.refused.length > 0) {
    printFindings(ctx, report.refused);
    ctx.out.error(t('cli.generate.refused', { count: report.refused.length }));
    setData(ctx, { refused: json(report.refused) });
    return { code: 1, report };
  }
  for (const p of report.written) ctx.out.info(`  ${dryRun ? '~' : '+'} ${p}`);
  for (const o of report.orphans) ctx.out.warn(t('cli.generate.orphan', { path: o.path, name: o.name, orphan: o.orphan }));
  for (const p of report.merged) ctx.out.info(t('cli.generate.merged', { path: p }));
  for (const p of report.conflicts) ctx.out.warn(t('cli.generate.conflict', { path: p, merge: `.solobrand/merges/${p}` }));
  let pruned: readonly string[] = [];
  // This run's obsolete files and the ones left by an earlier «no» (the manifest no longer lists those).
  const candidates = dryRun ? report.obsolete : [...new Set([...report.obsolete, ...(await readPending(ctx.cwd))])].sort();
  if (candidates.length > 0 && !dryRun) {
    const yes = prune || (confirm !== null && (await confirm(t('cli.generate.prune_question', { count: candidates.length }))));
    if (yes) {
      try {
        const result = await pruneObsolete(ctx.cwd, candidates);
        await writePending(ctx.cwd, []);
        pruned = result.pruned;
        for (const p of pruned) ctx.out.info(`  - ${p}`);
        if (result.backup !== null) ctx.out.success(t('cli.generate.pruned', { count: pruned.length, backup: result.backup }));
      } catch (e) {
        if (!(e instanceof OutsideRootError)) throw e;
        ctx.out.error(t('cli.generate.outside_root', { path: e.path }));
        return { code: 1, report };
      }
    } else {
      for (const p of candidates) ctx.out.warn(t('cli.generate.obsolete', { path: p }));
      await writePending(ctx.cwd, candidates);
      ctx.out.info(t('cli.generate.prune_hint'));
    }
  } else {
    for (const p of report.obsolete) ctx.out.warn(t('cli.generate.obsolete', { path: p }));
  }
  ctx.out.success(
    t(dryRun ? 'cli.generate.dry_run' : 'cli.generate.done', { written: report.written.length, unchanged: report.unchanged.length, skipped: report.skipped.length }),
  );
  setData(ctx, { dryRun, written: report.written, unchanged: report.unchanged, skipped: report.skipped, orphans: report.orphans, obsolete: candidates, pruned, merged: report.merged, conflicts: report.conflicts });
  return { code: 0, report };
}

export function makeGenerateCommand(name: 'generate' | 'import', fs?: FileSystem, confirm: () => ((question: string) => Promise<boolean>) | null = terminalConfirm): Command {
  return {
    name,
    description: name === 'generate' ? 'cli.generate.description' : 'cli.import.description',
    usage: `sb ${name} [--dry-run] [--force] [--prune] [--plugins]`,
    async run(ctx) {
      return (await runGenerate(ctx, fs, confirm())).code;
    },
  };
}

type Check = (fs: FileSystem, root: string, options?: { readonly strict?: boolean }) => Promise<readonly CheckFinding[]>;

export function makeCheckCommand(name: 'verify' | 'guard' | 'audit', check: Check, fs?: FileSystem): Command {
  return {
    name,
    description: `cli.${name}.description`,
    usage: name === 'verify' ? 'sb verify [--plugins] [--strict]' : `sb ${name} [--strict]`,
    async run(ctx) {
      if (name === 'verify' && ctx.flags['plugins'] === true) return runVerifyPlugins(ctx);
      // --strict (SoloBrand's own verifier, P24-180): every file of app/ is judged, and a check that
      // could not run fails, never passes.
      const strict = ctx.flags['strict'] === true;
      const findings = await check(fs ?? nodeFileSystem(), posixRoot(ctx.cwd), { strict });
      printFindings(ctx, findings);
      setData(ctx, { framework: GENERATOR_VERSION, findings: json(findings) });
      const failing = strict ? findings.filter((f) => f.advisory !== true || f.kind === 'semantic_unchecked') : blocking(findings);
      if (failing.length > 0) {
        ctx.out.error(t('cli.check.findings', { command: name, count: failing.length }));
        if (name === 'guard') ctx.out.info(t('cli.guard.hint'));
        if (name === 'verify') ctx.out.info(t('cli.verify.hint'));
        if (name === 'audit') ctx.out.info(t('cli.audit.hint'));
        return 1;
      }
      ctx.out.success(t('cli.check.clean', { command: name }));
      return 0;
    },
  };
}

/**
 * `sb verify --plugins`: every plugin and theme of the app against the rules that let it install in
 * any app without copying code (manifest, lang, imports, host, contracts, events, tokens, texts).
 */
export function runVerifyPlugins(ctx: CommandContext, framework: string = cliVersion()): number {
  const findings = verifyAppPlugins(ctx.cwd, framework);
  const l = locale();
  for (const f of findings) ctx.out.error(`${f.plugin} [${f.rule}] ${f.where}  ${pluginFindingText(f, l)}`);
  setData(ctx, { findings: findings.map((f) => ({ plugin: f.plugin, rule: f.rule, where: f.where, key: f.key, params: f.params, message: pluginFindingText(f, 'en') })) });
  if (findings.length > 0) {
    ctx.out.error(t('cli.verify.plugins_findings', { count: findings.length }));
    return 1;
  }
  ctx.out.success(t('cli.verify.plugins_clean', { count: countAppPlugins(ctx.cwd) }));
  return 0;
}

export function makeFixCommand(fs?: FileSystem): Command {
  return {
    name: 'fix',
    description: 'cli.fix.description',
    usage: 'sb fix',
    async run(ctx) {
      const report = await fix(fs ?? nodeFileSystem(), posixRoot(ctx.cwd));
      for (const f of report.fixed) ctx.out.info(`  ✓ ${findingText(f)}`);
      printFindings(ctx, report.remaining);
      setData(ctx, { fixed: json(report.fixed), remaining: json(report.remaining), written: report.written });
      const failing = blocking(report.remaining);
      if (failing.length > 0) {
        ctx.out.error(t('cli.fix.remaining', { count: failing.length }));
        return 1;
      }
      ctx.out.success(report.fixed.length === 0 ? t('cli.fix.nothing') : t('cli.fix.done', { count: report.fixed.length, files: report.written.length }));
      return 0;
    },
  };
}

/** `sb adopt <file…>` / `sb adopt --edited` (P24-180): the app takes generated files over. */
export function makeAdoptCommand(fs?: FileSystem): Command {
  return {
    name: 'adopt',
    description: 'cli.adopt.description',
    usage: 'sb adopt <file…> | sb adopt --edited',
    async run(ctx) {
      const edited = ctx.flags['edited'] === true;
      if (!edited && ctx.args.length === 0) {
        ctx.out.error(t('cli.adopt.usage'));
        return 1;
      }
      const r = await adopt(fs ?? nodeFileSystem(), posixRoot(ctx.cwd), edited ? 'edited' : ctx.args.map((a) => a.replace(/\\/g, '/').replace(/^\.\//, '')));
      setData(ctx, { adopted: r.adopted, already: r.already, refused: r.refused, written: r.written });
      for (const p of r.already) ctx.out.info(t('cli.adopt.already', { path: p }));
      if (r.refused.length > 0) {
        for (const x of r.refused) ctx.out.error(renderMessage(`generator.adopt.${x.reason}`, { path: x.path }, locale()));
        return 1;
      }
      if (r.adopted.length === 0) ctx.out.success(t('cli.adopt.nothing'));
      else ctx.out.success(t('cli.adopt.done', { count: r.adopted.length, paths: r.adopted.join(', ') }));
      return 0;
    },
  };
}

/** `sb resolve <file…>` (P24-180): the person resolved a merge; the file as it is now is the answer. */
export function makeResolveCommand(fs?: FileSystem): Command {
  return {
    name: 'resolve',
    description: 'cli.resolve.description',
    usage: 'sb resolve <file…>',
    async run(ctx) {
      if (ctx.args.length === 0) {
        ctx.out.error(t('cli.resolve.usage'));
        return 1;
      }
      const r = await resolve(fs ?? nodeFileSystem(), posixRoot(ctx.cwd), ctx.args.map((a) => a.replace(/\\/g, '/').replace(/^\.\//, '')));
      setData(ctx, { resolved: r.resolved, refused: r.refused, written: r.written, removed: r.removed });
      if (r.refused.length > 0) {
        for (const x of r.refused) ctx.out.error(renderMessage(`generator.resolve.${x.reason}`, { path: x.path }, locale()));
        return 1;
      }
      ctx.out.success(t('cli.resolve.done', { count: r.resolved.length, paths: r.resolved.join(', ') }));
      return 0;
    },
  };
}

export const generatorCommands: readonly Command[] = [
  makeGenerateCommand('generate'),
  makeGenerateCommand('import'),
  makeScopesCommand(),
  makeCheckCommand('verify', verify),
  makeCheckCommand('guard', guard),
  makeCheckCommand('audit', audit),
  makeFixCommand(),
  makeAdoptCommand(),
  makeResolveCommand(),
  makeHuecosCommand(),
  makeEditCommand(),
];
