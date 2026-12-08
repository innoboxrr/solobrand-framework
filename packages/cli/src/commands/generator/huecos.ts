/**
 * `sb huecos` and `sb edit` (P24-121/122).
 *
 *   sb huecos [--json]                     where the app's code may go (contract huecos@1)
 *   sb edit --from edits.json [--dry-run] [--json]
 *
 * `sb edit` is the build Action's tool, not a service: SoloBrand's chat pushes a branch with an
 * `edits.json` (or the files already edited) and the Action is the authority — `sb edit` applies the
 * edits all or nothing, only inside huecos (or whole files the app owns), and refuses when `sb guard`
 * finds anything on the result. Exit 0 applied (or would, with --dry-run), 1 refused, 2 bad input.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { applyEdits, huecosReport, type FileSystem } from '@solobrand/generator';
import type { Command } from '../../index.js';
import { setData } from '../../output/index.js';
import { t } from '../../output/messages.js';
import { stringFlag } from '../support/args.js';
import { nodeFileSystem, posixRoot } from '../support/fs.js';

export function makeHuecosCommand(fs?: FileSystem): Command {
  return {
    name: 'huecos',
    description: 'cli.huecos.description',
    usage: 'sb huecos [--json]',
    async run(ctx) {
      const report = await huecosReport(fs ?? nodeFileSystem(), posixRoot(ctx.cwd));
      setData(ctx, { ...report });
      if (report.manifest === null) {
        ctx.out.error(t('cli.huecos.no_manifest'));
        return 1;
      }
      for (const f of report.files) {
        const marks = [f.exists ? '' : ' (missing)', f.edited ? ' (edited outside huecos)' : '', f.problems.length > 0 ? ' (broken markers)' : ''].join('');
        ctx.out.info(`${f.kind === 'once' ? '·' : '▸'} ${f.path}${marks}`);
        for (const h of f.huecos) ctx.out.info(`    ${h.name}  ${h.open}–${h.close}  ${h.lines}`);
      }
      const huecos = report.files.reduce((n, f) => n + f.huecos.length, 0);
      ctx.out.success(t('cli.huecos.summary', { files: report.files.length, huecos }));
      return 0;
    },
  };
}

export function makeEditCommand(fs?: FileSystem): Command {
  return {
    name: 'edit',
    description: 'cli.edit.description',
    usage: 'sb edit --from <edits.json> [--dry-run] [--json]',
    async run(ctx) {
      const from = stringFlag(ctx.flags, 'from');
      if (from === undefined) {
        ctx.out.error(t('cli.edit.no_from'));
        return 2;
      }
      let edits: unknown;
      try {
        edits = JSON.parse(await readFile(isAbsolute(from) ? from : join(ctx.cwd, from), 'utf8'));
      } catch {
        ctx.out.error(t('cli.edit.bad_file', { file: from }));
        return 2;
      }
      const list = Array.isArray(edits) ? edits : typeof edits === 'object' && edits !== null && Array.isArray((edits as { edits?: unknown }).edits) ? (edits as { edits: unknown[] }).edits : null;
      if (list === null || list.length === 0) {
        ctx.out.error(t('cli.edit.bad_file', { file: from }));
        return 2;
      }
      const dryRun = ctx.flags['dry-run'] === true;
      const result = await applyEdits(fs ?? nodeFileSystem(), posixRoot(ctx.cwd), list, { dryRun });
      setData(ctx, { ok: result.ok, written: result.written, issues: result.issues, findings: result.findings.map((f) => ({ kind: f.kind, path: f.path, line: f.line ?? null, messageKey: f.messageKey, params: f.params, message: f.message })) });
      for (const i of result.issues) ctx.out.error(`#${i.index} ${i.file}${i.hueco !== undefined ? ` [${i.hueco}]` : ''}: ${i.code}`);
      for (const f of result.findings) ctx.out.error(`${f.path}${f.line !== undefined ? `:${f.line}` : ''}  ${f.message}`);
      if (!result.ok) {
        ctx.out.error(t('cli.edit.refused', { issues: result.issues.length, findings: result.findings.length }));
        return 1;
      }
      ctx.out.success(dryRun ? t('cli.edit.would', { count: list.length }) : t('cli.edit.done', { count: result.written.length }));
      return 0;
    },
  };
}
