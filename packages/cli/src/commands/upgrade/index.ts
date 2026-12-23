/**
 * `sb outdated` and `sb upgrade`, like composer outdated / update.
 *
 * The framework moves in lockstep: every @solobrand/* the app uses goes to the
 * same version (`--to x.y.z`, or the newest `latest` among them). After the
 * install, each package's codemods (`solobrand.codemods` in its package.json)
 * whose version is in (installed, target] run in version order, then
 * `sb generate` re-renders the app from app.json (huecos kept).
 */
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Command, CommandContext } from '../../index.js';
import { columns, setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { hookErrorText } from '../add/index.js';
import { runGenerate } from '../generator/index.js';
import { stringFlag } from '../support/args.js';
import { HookError, loadHook } from '../support/hooks.js';
import { declaredPackages, installedPackage, isRecord, readJson, solobrandField, type Json } from '../support/packages.js';
import { nodeRunner, tail, type Runner } from '../support/process.js';
import { compareVersions, maxVersion, parseVersion } from '../support/semver.js';
import { fetchPackage, registryBase, type FetchLike, type RegistryInfo } from './registry.js';
import { CodemodFailed, runCodemods } from './codemods.js';
import { readSpec } from '@solobrand/generator';
import { cliVersion } from '../new/index.js';
import { nodeFileSystem, posixRoot } from '../support/fs.js';

export interface UpgradeDeps {
  readonly runner?: Runner;
  readonly fetch?: FetchLike;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** The version of the sb running this upgrade (default: its package.json, read before the install). */
  readonly cliVersion?: () => string;
}

export interface Row {
  readonly name: string;
  readonly range: string;
  readonly dev: boolean;
  readonly installed: string | null;
  readonly latest: string | null;
  readonly versions: readonly string[];
  readonly outdated: boolean;
  readonly error?: string;
}

export interface Codemod {
  readonly package: string;
  readonly version: string;
  readonly module: string;
  readonly dir: string;
}

const defaultFetch: FetchLike = (url, init) => fetch(url, init);

/** The app's @solobrand/* with installed and latest versions; null when the app has no package.json. */
export async function collectRows(ctx: CommandContext, deps: UpgradeDeps): Promise<Row[] | null> {
  const pkg = await readJson(join(ctx.cwd, 'package.json'));
  if (pkg === null) return null;
  const base = registryBase(deps.env ?? process.env);
  const rows: Row[] = [];
  for (const d of declaredPackages(pkg)) {
    const installed = ((await installedPackage(ctx.cwd, d.name))?.json['version'] as string | undefined) ?? null;
    let info: RegistryInfo = { latest: null, versions: [] };
    let error: string | undefined;
    if (base === null) error = 'registry';
    else {
      try {
        info = await fetchPackage(deps.fetch ?? defaultFetch, base, d.name);
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    }
    const outdated = info.latest !== null && (installed === null || compareVersions(info.latest, installed) > 0);
    rows.push({ ...d, installed, latest: info.latest, versions: info.versions, outdated, ...(error === undefined ? {} : { error }) });
  }
  return rows;
}

function printRows(ctx: CommandContext, rows: readonly Row[]): void {
  const table = [[t('cli.outdated.col.package'), t('cli.outdated.col.installed'), t('cli.outdated.col.latest')]];
  for (const r of rows) table.push([r.name, r.installed ?? '-', r.latest ?? (r.error !== undefined ? `? (${r.error})` : '-')]);
  for (const line of columns(table)) ctx.out.info(line);
}

const rowJson = (r: Row) => ({ name: r.name, range: r.range, dev: r.dev, installed: r.installed, latest: r.latest, outdated: r.outdated, error: r.error ?? null });

export function makeOutdatedCommand(deps: UpgradeDeps = {}): Command {
  return {
    name: 'outdated',
    description: 'cli.outdated.description',
    usage: 'sb outdated [--strict]',
    async run(ctx) {
      const rows = await collectRows(ctx, deps);
      if (rows === null) {
        ctx.out.error(t('cli.app.no_package_json'));
        return 1;
      }
      if (rows.length === 0) {
        ctx.out.info(t('cli.outdated.none_installed'));
        setData(ctx, { packages: [] });
        return 0;
      }
      printRows(ctx, rows);
      const outdated = rows.filter((r) => r.outdated);
      const failed = rows.filter((r) => r.error !== undefined);
      if (failed.length > 0) ctx.out.warn(t('cli.outdated.registry_failed', { count: failed.length }));
      if (outdated.length === 0) ctx.out.success(t('cli.outdated.up_to_date'));
      else ctx.out.info(t('cli.outdated.some', { count: outdated.length }));
      setData(ctx, { packages: rows.map(rowJson) });
      return ctx.flags['strict'] === true && (outdated.length > 0 || failed.length > 0) ? 1 : 0;
    },
  };
}

/** Codemods of one package after the upgrade, in (from, to], sorted by version. */
export function codemodsOf(name: string, dir: string, json: Json, from: string | null, to: string): Codemod[] {
  if (from === null) return [];
  const raw = solobrandField(json)['codemods'];
  const list: { version: string; module: string }[] = [];
  if (Array.isArray(raw)) {
    for (const c of raw) if (isRecord(c) && typeof c['version'] === 'string' && typeof c['module'] === 'string') list.push({ version: c['version'], module: c['module'] });
  } else if (isRecord(raw)) {
    for (const [version, module] of Object.entries(raw)) if (typeof module === 'string') list.push({ version, module });
  }
  return list
    .filter((c) => parseVersion(c.version) !== null && compareVersions(c.version, from) > 0 && compareVersions(c.version, to) <= 0)
    .sort((a, b) => compareVersions(a.version, b.version))
    .map((c) => ({ package: name, version: c.version, module: c.module, dir }));
}

/** The framework version `.solobrand/manifest.json` was generated with (null: none, or unreadable). */
export async function manifestFramework(cwd: string): Promise<string | null> {
  const m = await readJson(join(cwd, '.solobrand', 'manifest.json'));
  return m !== null && isRecord(m) && typeof m['framework'] === 'string' ? m['framework'] : null;
}

/**
 * app.json's `framework` follows the upgrade (P24-167, anexo C H-12): a range whose floor is older
 * than `target` (`"^0.1.3"` in an app on 0.1.25) becomes `"^<target>"`, so the console and the
 * plugins' checks read the version the app really needs. Only that string is replaced in the text
 * (the rest of app.json keeps its formatting); a newer floor, a missing key or an unreadable
 * range is left alone. Returns the old range when it changed.
 */
export async function bumpAppJsonFramework(cwd: string, target: string): Promise<string | null> {
  const file = join(cwd, 'app.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return null;
  }
  let spec: unknown;
  try {
    spec = JSON.parse(text);
  } catch {
    return null;
  }
  const range = isRecord(spec) ? spec['framework'] : undefined;
  if (typeof range !== 'string') return null;
  const floor = /^\s*(?:\^|~|>=)?\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*$/.exec(range)?.[1];
  if (floor === undefined || parseVersion(floor) === null || compareVersions(floor, target) >= 0) return null;
  const quoted = JSON.stringify(range);
  const at = new RegExp(`("framework"\\s*:\\s*)${quoted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  if (!at.test(text)) return null;
  await writeFile(file, text.replace(at, (_, key: string) => `${key}"^${target}"`));
  return range;
}

/**
 * `sb generate` after an upgrade (or with --plugins for an app with no model yet), by the sb of the
 * target version: the generator stamps its own version on the composition and the manifest.
 */
async function regenerate(ctx: CommandContext, runner: Runner, running: string, target: string, capture: boolean): Promise<{ code: number; generated: boolean }> {
  const spec = existsSync(join(ctx.cwd, 'app.json')) ? await readSpec(nodeFileSystem(), posixRoot(ctx.cwd)) : null;
  // A new app with no model yet (as sb new leaves it) still has a plugin composition stamped
  // with the framework version: only that is regenerated (`sb generate --plugins`).
  // (Since 0.1.63 no model is a valid app.json; an older generator reported it as `no_models`.)
  const modelless =
    spec !== null && (spec.ok ? Object.keys(spec.spec.models).length === 0 : spec.findings.every((f) => f.messageKey === 'generator.spec.no_models'));
  const composable = modelless && existsSync(join(ctx.cwd, '.solobrand', 'manifest.json'));
  if (modelless && !composable) {
    ctx.out.info(t('cli.upgrade.nothing_to_generate'));
  } else if (spec !== null) {
    ctx.out.info(t(modelless ? 'cli.upgrade.regenerating_plugins' : 'cli.upgrade.regenerating'));
    const args = modelless ? ['generate', '--plugins'] : ['generate'];
    // This process runs the sb loaded BEFORE the upgrade: its generator would stamp the old
    // version on what it writes (the composition and the manifest then read as stale). When
    // the installed @solobrand/cli moved to another version than this one, the new one regenerates.
    const installedCli = (await installedPackage(ctx.cwd, '@solobrand/cli'))?.json['version'];
    if (installedCli === target && target !== running) {
      const g = await runner('npx', ['--no-install', 'sb', ...args], { cwd: ctx.cwd, capture });
      if (g.code !== 0) {
        ctx.out.error(t('cli.upgrade.generate_failed', { code: g.code }));
        setData(ctx, { stderr: tail(g.stderr) });
        return { code: 1, generated: false };
      }
    } else {
      const g = await runGenerate(modelless ? { ...ctx, flags: { ...ctx.flags, plugins: true } } : ctx);
      if (g.code !== 0) return { code: g.code, generated: false };
    }
    return { code: 0, generated: true };
  }
  return { code: 0, generated: false };
}

export function makeUpgradeCommand(deps: UpgradeDeps = {}): Command {
  return {
    name: 'upgrade',
    description: 'cli.upgrade.description',
    usage: 'sb upgrade [--to x.y.z] [--dry-run] [--force]',
    async run(ctx) {
      // Read NOW: when this sb is the app's own (node_modules/@solobrand/cli), the install below
      // replaces its package.json on disk while the old code stays loaded in this process.
      const running = (deps.cliVersion ?? cliVersion)();
      const rows = await collectRows(ctx, deps);
      if (rows === null) {
        ctx.out.error(t('cli.app.no_package_json'));
        return 1;
      }
      if (rows.length === 0) {
        ctx.out.info(t('cli.outdated.none_installed'));
        return 0;
      }
      // The pins of package.json are the app's version, not what node_modules happens to hold (a branch switched
      // without `npm ci`): when they disagree, «already at x» would bump app.json and skip the pins and codemods.
      const unsynced = rows.filter((r) => r.installed !== null && parseVersion(r.range) !== null && r.installed !== r.range.replace(/^v/, ''));
      if (unsynced.length > 0) {
        ctx.out.error(t('cli.upgrade.not_synced', { list: unsynced.map((r) => `${r.name} (package.json ${r.range}, node_modules ${r.installed})`).join(', ') }));
        setData(ctx, { unsynced: unsynced.map((r) => ({ name: r.name, pinned: r.range, installed: r.installed })) });
        return 1;
      }
      const failed = rows.filter((r) => r.error !== undefined);
      if (failed.length > 0) {
        ctx.out.error(t('cli.upgrade.registry_failed', { list: failed.map((r) => r.name).join(', ') }));
        return 1;
      }
      const explicit = stringFlag(ctx.flags, 'to');
      if (explicit !== undefined && parseVersion(explicit) === null) {
        ctx.out.error(t('cli.upgrade.bad_version', { version: explicit }));
        return 2;
      }
      const target = explicit ?? maxVersion(rows.flatMap((r) => (r.latest === null ? [] : [r.latest])));
      if (target === null) {
        ctx.out.error(t('cli.upgrade.no_target'));
        return 1;
      }
      const lacking = rows.filter((r) => !r.versions.includes(target));
      if (lacking.length > 0) {
        ctx.out.error(t('cli.upgrade.not_published', { version: target, list: lacking.map((r) => r.name).join(', ') }));
        return 1;
      }
      const moving = rows.filter((r) => r.installed !== target);
      const plan = moving.map((r) => ({ name: r.name, from: r.installed, to: target }));
      setData(ctx, { target, plan });
      if (moving.length === 0) {
        // P24-144: an sb of 0.1.20 or older regenerated with its own (old) generator after the
        // install, so the plugin composition and the manifest kept the old version. The packages
        // are already there: only the regeneration is left, by the sb of this version.
        const stamped = await manifestFramework(ctx.cwd);
        const stale = stamped !== null && parseVersion(stamped) !== null && compareVersions(stamped, target) < 0;
        // app.json's framework range is part of the spec the manifest hashes: bumping it means
        // regenerating, like a stale stamp.
        const declared = ctx.flags['dry-run'] === true ? null : await bumpAppJsonFramework(ctx.cwd, target);
        if (declared !== null) ctx.out.info(t('cli.upgrade.app_json_framework', { from: declared, version: target }));
        if ((!stale && declared === null) || ctx.flags['dry-run'] === true) {
          if (stale) ctx.out.info(t('cli.upgrade.stale_generated', { from: stamped, version: target }));
          ctx.out.success(t('cli.upgrade.already', { version: target }));
          setData(ctx, { generated: false, stale });
          return 0;
        }
        if (stale) ctx.out.info(t('cli.upgrade.stale_generated', { from: stamped, version: target }));
        const g = await regenerate(ctx, deps.runner ?? nodeRunner, running, target, ctx.flags['json'] === true);
        if (g.code !== 0) return g.code;
        setData(ctx, { generated: g.generated, stale });
        ctx.out.success(t('cli.upgrade.already', { version: target }));
        return 0;
      }
      for (const p of plan) ctx.out.info(`  ${p.name}  ${p.from ?? '-'} → ${p.to}`);
      if (ctx.flags['dry-run'] === true) {
        ctx.out.info(t('cli.upgrade.dry_run'));
        return 0;
      }

      const runner = deps.runner ?? nodeRunner;
      const capture = ctx.flags['json'] === true;
      for (const dev of [false, true]) {
        const group = moving.filter((r) => r.dev === dev).map((r) => `${r.name}@${target}`);
        if (group.length === 0) continue;
        const r = await runner('npm', ['install', ...group, ...(dev ? ['--save-dev'] : []), '--save-exact'], { cwd: ctx.cwd, capture });
        if (r.code !== 0) {
          ctx.out.error(t('cli.upgrade.install_failed', { code: r.code }));
          setData(ctx, { stderr: tail(r.stderr) });
          return 1;
        }
      }

      const codemods: Codemod[] = [];
      for (const r of moving) {
        const pkg = await installedPackage(ctx.cwd, r.name);
        if (pkg !== null) codemods.push(...codemodsOf(r.name, pkg.dir, pkg.json, r.installed, target));
      }
      codemods.sort((a, b) => compareVersions(a.version, b.version) || (a.package < b.package ? -1 : 1));
      // The one runner (./codemods.ts): buffered writes, confined to the app, recorded in the ledger.
      let ran: readonly string[] = [];
      try {
        const result = await runCodemods({
          cwd: ctx.cwd,
          steps: codemods,
          from: (name) => plan.find((p) => p.name === name)?.from ?? null,
          to: target,
          log: (m) => ctx.out.info(m),
        });
        ran = result.ran.map((id) => id.split(':')[0] ?? id);
        for (const id of result.ran) ctx.out.info(t('cli.upgrade.codemod', { id: id.split(':')[0] ?? id }));
        setData(ctx, { codemodsSkipped: result.skipped, codemodsChanged: result.changed });
      } catch (e) {
        if (!(e instanceof CodemodFailed)) throw e;
        const id = `${e.step.package}@${e.step.version}`;
        ctx.out.error(e.cause instanceof HookError ? hookErrorText(e.cause, e.step.package) : t('cli.upgrade.codemod_failed', { id, detail: e.message }));
        setData(ctx, { codemods: ran, failedCodemod: id });
        return 1;
      }
      setData(ctx, { codemods: ran });
      const declared = await bumpAppJsonFramework(ctx.cwd, target);
      if (declared !== null) ctx.out.info(t('cli.upgrade.app_json_framework', { from: declared, version: target }));

      const g = await regenerate(ctx, runner, running, target, capture);
      if (g.code !== 0) return g.code;
      const generated = g.generated;
      setData(ctx, { generated });
      ctx.out.success(t('cli.upgrade.done', { version: target, count: moving.length }));
      return 0;
    },
  };
}

export const outdatedCommand: Command = makeOutdatedCommand();
export const upgradeCommand: Command = makeUpgradeCommand();
