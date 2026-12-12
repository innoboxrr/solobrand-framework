/**
 * `sb new <name>`: a working app from `templates/app` (auth included).
 * Copies the template, fills `{{app_name}}`, `{{app_title}}` and
 * `{{framework_version}}`, and prints the next steps. It runs nothing:
 * no install, no git, no network.
 */
import { existsSync, readFileSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { generateAppKey as coreGenerateAppKey } from '@solobrand/core';
import { generate, readSpec } from '@solobrand/generator';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Command } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { stringFlag } from '../support/args.js';
import { nodeFileSystem, posixRoot } from '../support/fs.js';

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

/** The name of this repository's root package.json: the only checkout whose `templates/app` is trusted. */
export const MONOREPO_NAME = 'solobrand-framework';

/** Whether `dir` is this framework's own checkout (its root package.json says so). */
export function isFrameworkCheckout(dir: string): boolean {
  try {
    return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>)['name'] === MONOREPO_NAME;
  } catch {
    return false;
  }
}

/**
 * Where the template may be (AUD-44). Inside this monorepo, its own `templates/app` (always
 * current); everywhere else, ONLY the copy shipped in the package. Installed, `../../` is
 * `node_modules/`, and `node_modules/templates/app` is whatever an unscoped package named
 * `templates` put there.
 */
export function defaultTemplateCandidates(packageRoot: string = PACKAGE_ROOT): string[] {
  const repo = resolve(packageRoot, '..', '..');
  const shipped = join(packageRoot, 'templates', 'app');
  return isFrameworkCheckout(repo) ? [join(repo, 'templates', 'app'), shipped] : [shipped];
}

/** A fresh APP_KEY: 32 random bytes in base64url, drawn by the one rule of @solobrand/core (P24-172). */
export function generateAppKey(): string {
  return coreGenerateAppKey();
}

/** `.dev.vars` from the template's `.dev.vars.example`, with a fresh APP_KEY (never the placeholder). */
export function devVars(example: string | null, key: string = generateAppKey()): string {
  const base = example ?? '';
  const lines = ['# Local secrets for `wrangler dev`, written by `sb new`. Never commit this file.', ...base.split(/\r?\n/).filter((l) => !l.startsWith('# Copy to .dev.vars'))];
  while (lines.at(-1) === '') lines.pop();
  const at = lines.findIndex((l) => l.startsWith('APP_KEY='));
  if (at === -1) lines.push(`APP_KEY=${key}`);
  else lines[at] = `APP_KEY=${key}`;
  return `${lines.join('\n')}\n`;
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

/** `sb generate` on the new app, quietly. False when it could not (the app is still usable: run it by hand). */
async function generateFresh(dest: string): Promise<boolean> {
  if (!existsSync(join(dest, 'app.json'))) return true;
  try {
    const fs = nodeFileSystem();
    const root = posixRoot(dest);
    const spec = await readSpec(fs, root);
    if (!spec.ok) return false;
    const report = await generate(spec.spec, fs, { root });
    return report.refused.length === 0;
  } catch {
    return false;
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
      // AUD-44: what .dev.vars.example promises — a random APP_KEY, never its CHANGE_ME.
      const devVarsPath = join(dest, '.dev.vars');
      if (!existsSync(devVarsPath)) {
        const examplePath = join(dest, '.dev.vars.example');
        await writeFile(devVarsPath, devVars(existsSync(examplePath) ? await readFile(examplePath, 'utf8') : null));
      }
      // The copy carries the template's generated files and manifest, written for the template's own
      // app.json: generate once for THIS app.json, so a fresh app starts with `sb verify` and
      // `sb doctor` green (P24-177), whatever the template's generated files lag behind.
      const generated = await generateFresh(dest);
      if (!generated) ctx.out.warn(t('cli.new.generate_failed'));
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
