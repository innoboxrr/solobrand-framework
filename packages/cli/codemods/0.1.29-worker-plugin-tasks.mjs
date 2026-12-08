/**
 * 0.1.29 (P24-127): the app's cron runs its plugins' scheduled tasks. `src/worker.ts` belongs to
 * the framework but lives in the app, so `sb upgrade` patches it:
 *
 *   - before its `ctx.waitUntil(Promise.all(jobs)…)` it gets
 *     `jobs.push(runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON }));`
 *     (without `{ dailyCron }` when the worker has no PRUNE_CRON: the default is the template's);
 *   - `runPluginTasks` joins its `@solobrand/plugins` import (or a new one), and `plugins` its
 *     `../app/plugins.generated.js` import (or a new one); the app's own jobs stay as they are;
 *   - a worker with no `ctx.waitUntil(Promise.all(jobs)` is left alone with a log line.
 *
 * Idempotent: a worker that already calls runPluginTasks is not touched.
 */
export const description = 'src/worker.ts: the cron runs the active plugins’ scheduled tasks (P24-127)';

function addNamed(src, from, names) {
  const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${from.replace(/[./]/g, (c) => `\\${c}`)}';`);
  const m = re.exec(src);
  if (m === null) return null;
  const have = m[1].split(',').map((s) => s.trim()).filter((s) => s !== '');
  const plain = have.map((h) => h.replace(/^type\s+/, ''));
  const add = names.filter((n) => !plain.includes(n));
  if (add.length === 0) return src;
  return src.replace(m[0], `import { ${[...have, ...add].join(', ')} } from '${from}';`);
}

function addImport(src, line, after) {
  if (src.includes(line)) return src;
  // Beside its sibling import when there is one (the template keeps @solobrand/* together).
  const sibling = after === undefined ? null : new RegExp(`^import [^\\n]*from '${after.replace(/[./]/g, (c) => `\\${c}`)}';\\n`, 'm').exec(src);
  if (sibling !== null) {
    const at = sibling.index + sibling[0].length;
    return `${src.slice(0, at)}${line}\n${src.slice(at)}`;
  }
  const imports = [...src.matchAll(/^import [^\n]*;\n/gm)];
  const last = imports[imports.length - 1];
  if (last === undefined) return `${line}\n${src}`;
  const at = (last.index ?? 0) + last[0].length;
  return `${src.slice(0, at)}${line}\n${src.slice(at)}`;
}

/** The patched worker, or null when it has no place for the job (or already runs it: unchanged). */
export function patchWorker(source) {
  if (/\brunPluginTasks\s*\(/.test(source)) return source;
  const wait = /^([ \t]*)ctx\.waitUntil\(Promise\.all\(jobs\)/m.exec(source);
  if (wait === null) return null;
  const indent = wait[1];
  const daily = /\bconst PRUNE_CRON\b/.test(source) ? ', { dailyCron: PRUNE_CRON }' : '';
  // `plugins` may already name something else in the worker: then the import is aliased.
  const taken = /\b(?:const|let|function)\s+plugins\b/.test(source);
  const local = taken ? 'appPlugins' : 'plugins';
  const job = `${indent}// On every tick, the due scheduled tasks of the active plugins (P24-127): plugins add no crons.\n${indent}jobs.push(runPluginTasks(app, ${local}, controller${daily}));\n`;
  let src = source.slice(0, wait.index) + job + source.slice(wait.index);
  src = addNamed(src, '@solobrand/plugins', ['runPluginTasks']) ?? addImport(src, "import { runPluginTasks } from '@solobrand/plugins';", '@solobrand/platform');
  const name = taken ? 'plugins as appPlugins' : 'plugins';
  src = addNamed(src, '../app/plugins.generated.js', [name]) ?? addImport(src, `import { ${name} } from '../app/plugins.generated.js';`);
  return src;
}

export default async function (api) {
  const path = 'src/worker.ts';
  let source;
  try {
    source = (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    api.log('src/worker.ts: not found, nothing to do');
    return;
  }
  const patched = patchWorker(source);
  if (patched === null) {
    api.log("src/worker.ts: no `ctx.waitUntil(Promise.all(jobs)` to put the plugins' tasks before; add `jobs.push(runPluginTasks(app, plugins, controller, { dailyCron: PRUNE_CRON }));` to your scheduled() by hand (runPluginTasks from @solobrand/plugins, plugins from ../app/plugins.generated.js)");
    return;
  }
  if (patched === source) {
    api.log('src/worker.ts: already runs the plugins’ tasks');
    return;
  }
  await api.write(path, patched);
  api.log('src/worker.ts: the cron runs the active plugins’ scheduled tasks');
}
