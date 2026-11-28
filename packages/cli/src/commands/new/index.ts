/**
 * `sb new <name>`: a working app from `templates/app` (auth included).
 * Copies the template, fills `{{app_name}}`, `{{app_title}}` and
 * `{{framework_version}}`, and prints the next steps. It runs nothing:
 * no install, no git, no network.
 */
import { existsSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { stringFlag } from '../support/args.js';

/** The template's own folders that never travel. */
const SKIP = new Set(['node_modules', '.wrangler', 'dist', 'coverage', '.git']);
const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/** Same rule as app.json's `app`: kebab-case, so it is a safe folder and package name. */
export function isAppName(name: string): boolean {
  return name.length <= 64 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name);
}

/** `my-shop` → `My Shop`. */
export function appTitle(name: string): string {
  return name
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

const PACKAGE_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** The cli's own version: the framework moves in lockstep, so the app pins this. */
export function cliVersion(): string {
  try {
    const v: unknown = (JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as Record<string, unknown>)['version'];
    return typeof v === 'string' ? v : '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** Where the template may be: shipped with the cli, or the repo checkout next to it. */
export function defaultTemplateCandidates(): string[] {
  return [join(PACKAGE_ROOT, 'templates', 'app'), resolve(PACKAGE_ROOT, '..', '..', 'templates', 'app')];
}

export interface NewDeps {
  readonly templates?: readonly string[];
  readonly version?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export function fillPlaceholders(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (whole, key: string) => values[key] ?? whole);
}

interface CopyReport {
  files: number;
  symlinks: string[];
  unknown: Set<string>;
}

async function copyTemplate(src: string, dest: string, values: Readonly<Record<string, string>>, report: CopyReport, root = src): Promise<void> {
  await mkdir(dest, { recursive: true });
  for (const name of (await readdir(src)).sort()) {
    if (SKIP.has(name)) continue;
    const from = join(src, name);
    const st = await lstat(from);
    const rel = relative(root, from).split(sep).join('/');
    // A link in the template could point anywhere on this machine: never copied.
    if (st.isSymbolicLink()) {
      report.symlinks.push(rel);
      continue;
    }
    if (rel === '.solobrand/build') continue;
    // npm drops .gitignore from published packages, so a shipped template carries it as `gitignore`.
    const target = join(dest, name === 'gitignore' && !existsSync(join(src, '.gitignore')) ? '.gitignore' : name);
    if (st.isDirectory()) {
      await copyTemplate(from, target, values, report, root);
      continue;
    }
    const bytes = await readFile(from);
    if (bytes.includes(0)) {
      await writeFile(target, bytes);
    } else {
      const text = fillPlaceholders(bytes.toString('utf8'), values);
      for (const m of text.matchAll(PLACEHOLDER)) report.unknown.add(`${rel} {{${m[1] ?? ''}}}`);
      await writeFile(target, text);
    }
    report.files++;
  }
}

export function makeNewCommand(deps: NewDeps = {}): Command {
  return {
    name: 'new',
    description: 'cli.new.description',
    usage: 'sb new <name> [--template <dir>]',
    async run(ctx) {
      const name = ctx.args[0];
      if (name === undefined || !isAppName(name)) {
        ctx.out.error(t('cli.new.bad_name', { name: name ?? '' }));
        return 2;
      }
      const env = deps.env ?? process.env;
      const explicit = stringFlag(ctx.flags, 'template') ?? env['SOLOBRAND_TEMPLATE'];
      const candidates = explicit !== undefined ? [resolve(ctx.cwd, explicit)] : (deps.templates ?? defaultTemplateCandidates());
      const template = candidates.find((c) => existsSync(join(c, 'package.json')));
      if (template === undefined) {
        ctx.out.error(t('cli.new.no_template', { tried: candidates.join(', ') }));
        return 1;
      }
      const dest = join(ctx.cwd, name);
      if (existsSync(dest) && (await readdir(dest)).length > 0) {
        ctx.out.error(t('cli.new.exists', { dir: name }));
        return 1;
      }
      const values = { app_name: name, app_title: appTitle(name), framework_version: deps.version ?? cliVersion() };
      const report: CopyReport = { files: 0, symlinks: [], unknown: new Set() };
      await copyTemplate(template, dest, values, report);
      for (const s of report.symlinks) ctx.out.warn(t('cli.new.symlink_skipped', { path: s }));
      if (report.unknown.size > 0) ctx.out.warn(t('cli.new.unknown_placeholders', { list: [...report.unknown].join(', ') }));
      ctx.out.success(t('cli.new.done', { name, files: report.files }));
      const next = [`cd ${name}`, 'npm install', 'npx sb test', 'npx sb dev'];
      ctx.out.info(t('cli.new.next'));
      for (const step of next) ctx.out.info(`  ${step}`);
      setData(ctx, { dir: dest, template, files: report.files, version: values.framework_version, next, skipped: report.symlinks });
      return 0;
    },
  };
}

export const newCommand: Command = makeNewCommand();
