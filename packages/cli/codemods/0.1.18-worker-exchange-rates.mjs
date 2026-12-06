/**
 * 0.1.18 (P24-136): the daily cron of `src/worker.ts` refreshes the exchange rates of the app's
 * currencies (the host's `currency` part, else app.json's `currency`). `src/worker.ts` belongs to
 * the framework but lives in the app, so `sb upgrade` brings the change:
 *
 *   - a worker that is exactly one the template shipped (0.1.1 … 0.1.17) is replaced whole;
 *   - one with local changes (the app's own jobs) is patched: the imports it lacks and one job
 *     line beside `pruneAuth`, keeping everything else;
 *   - one it cannot patch is left alone, and UPGRADE-0.1.18.md says what to add by hand.
 *
 * Idempotent: a worker that already has the job is left as it is.
 */
import { createHash } from 'node:crypto';

export const description = 'src/worker.ts: the daily cron refreshes the exchange rates (P24-136)';

/** The template's src/worker.ts at 0.1.18 (with the composition's hostCurrencies, or null without one). */
export function workerSource(withHost) {
  const text = TEMPLATE;
  return withHost
    ? text
    : text.replace("import { hostCurrencies } from '../app/plugins.generated.js';\n", '').replace('readAppCurrency(spec), hostCurrencies));', 'readAppCurrency(spec), null));');
}

const TEMPLATE = "/**\n * The Worker entry. Like Laravel's `public/index.php`: it only hands the\n * request to the HTTP kernel. Nothing to write here.\n */\nimport { pruneAuth } from '@solobrand/auth';\nimport { dbTokens } from '@solobrand/db';\nimport type { Kernel } from '@solobrand/http';\nimport { flushPlatformOutboxOf, readAppCurrency, refreshExchangeRatesOf } from '@solobrand/platform';\nimport spec from '../app.json';\nimport { kernel } from '../app/kernel.js';\nimport { hostCurrencies } from '../app/plugins.generated.js';\nimport { createApp } from '../bootstrap/app.js';\n\ntype Env = Readonly<Record<string, unknown>>;\n\n/** The daily cron of wrangler.jsonc that prunes auth rows. */\nconst PRUNE_CRON = '17 3 * * *';\n\n// One kernel per isolate (and per env object): the app boots once, not per request.\nlet cached: { env: Env; kernel: Kernel } | null = null;\n\nfunction kernelFor(env: Env): Kernel {\n  if (cached === null || cached.env !== env) cached = { env, kernel: kernel(env) };\n  return cached.kernel;\n}\n\nexport default {\n  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {\n    return kernelFor(env).fetch(request, env, ctx);\n  },\n  // The crons in wrangler.jsonc (`triggers.crons`). Every 5 minutes: CRM events that could\n  // not be delivered at once leave the outbox. Once a day (PRUNE_CRON): expired sessions,\n  // ended throttle windows and spent links leave the database, so it does not grow forever;\n  // and the exchange rates of the app's currencies are refreshed from SoloBrand (fx.rates): the\n  // host's `currency` part when the app has one (the owner changes them in the panel), else\n  // app.json's `currency`, which is only the default.\n  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): void {\n    const app = createApp(env);\n    const jobs: Promise<unknown>[] = [flushPlatformOutboxOf(app)];\n    if (controller.cron === PRUNE_CRON) {\n      jobs.push(pruneAuth(app));\n      // The database is resolved after the app boots (refreshExchangeRatesOf boots it first).\n      jobs.push(refreshExchangeRatesOf(app, () => (app.has(dbTokens.database) ? app.make(dbTokens.database) : null), readAppCurrency(spec), hostCurrencies));\n    }\n    ctx.waitUntil(Promise.all(jobs).then(() => undefined));\n  },\n} satisfies ExportedHandler<Env>;\n";

/** sha256 of every src/worker.ts the template shipped before 0.1.18 (that imports @solobrand/platform). */
export const KNOWN = new Set(["705bdd3e895a689c570e85f53cec4f49a73ec37e66328ab82d80b46478dbc685", "5c5a358bc2e7c0fe96f17eea17062977850610b22a8ba44d6994c0d089a0e920", "51a4fd8813f7d143f1820f193709323fedd360bcfe0448a1836888e1ab69be2f"]);

const JOB = (spec, host) => `jobs.push(refreshExchangeRatesOf(app, () => (app.has(dbTokens.database) ? app.make(dbTokens.database) : null), readAppCurrency(${spec}), ${host}));`;

function addNamed(src, from, names) {
  const re = new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'${from.replace(/[/]/g, '\\/')}';`);
  const m = re.exec(src);
  if (m === null) return null;
  const have = m[1].split(',').map((s) => s.trim()).filter((s) => s !== '');
  const plain = have.map((h) => h.replace(/^type\s+/, ''));
  const add = names.filter((n) => !plain.includes(n));
  if (add.length === 0) return src;
  return src.replace(m[0], `import { ${[...have, ...add].join(', ')} } from '${from}';`);
}

function addImport(src, line) {
  if (src.includes(line)) return src;
  const imports = [...src.matchAll(/^import [^\n]*;\n/gm)];
  const last = imports[imports.length - 1];
  if (last === undefined) return `${line}\n${src}`;
  const at = (last.index ?? 0) + last[0].length;
  return `${src.slice(0, at)}${line}\n${src.slice(at)}`;
}

/** The patched worker, or null when it has no place for the job. */
export function patchWorker(source, withHost) {
  let src = source.replace(/^[ \t]*jobs\.push\(refreshExchangeRatesOf\([^\n]*\n/gm, '');
  const specName = /\bspec\b/.test(src) && !src.includes("from '../app.json'") ? 'appSpec' : 'spec';
  const job = JOB(specName, withHost ? 'hostCurrencies' : 'null');
  const single = /^([ \t]*)if \(controller\.cron === PRUNE_CRON\) jobs\.push\(pruneAuth\(app\)\);[ \t]*$/m;
  const inBlock = /^([ \t]*)jobs\.push\(pruneAuth\(app\)\);[ \t]*$/m;
  let m = single.exec(src);
  if (m !== null) {
    const i = m[1];
    src = src.replace(m[0], `${i}if (controller.cron === PRUNE_CRON) {\n${i}  jobs.push(pruneAuth(app));\n${i}  ${job}\n${i}}`);
  } else if ((m = inBlock.exec(src)) !== null) {
    src = src.replace(m[0], `${m[0]}\n${m[1]}${job}`);
  } else return null;
  let next = addNamed(src, '@solobrand/platform', ['readAppCurrency', 'refreshExchangeRatesOf']);
  src = next ?? addImport(src, "import { readAppCurrency, refreshExchangeRatesOf } from '@solobrand/platform';");
  next = addNamed(src, '@solobrand/db', ['dbTokens']);
  src = next ?? addImport(src, "import { dbTokens } from '@solobrand/db';");
  if (!src.includes("from '../app.json'")) src = addImport(src, `import ${specName} from '../app.json';`);
  if (withHost) src = addImport(src, "import { hostCurrencies } from '../app/plugins.generated.js';");
  return src;
}

const NOTE = (withHost) => `# Upgrade to 0.1.18: src/worker.ts by hand

\`sb upgrade\` could not place the exchange-rates job in your \`src/worker.ts\` (it has no
\`jobs.push(pruneAuth(app))\` to put it beside). Add, in the daily cron (\`PRUNE_CRON\`):

\`\`\`ts
${JOB('spec', withHost ? 'hostCurrencies' : 'null')}
\`\`\`

with these imports:

\`\`\`ts
import { dbTokens } from '@solobrand/db';
import { readAppCurrency, refreshExchangeRatesOf } from '@solobrand/platform';
import spec from '../app.json';
${withHost ? "import { hostCurrencies } from '../app/plugins.generated.js';\n" : ''}\`\`\`

Or start from the template's: \`npx @solobrand/cli new tmp\` and compare \`tmp/src/worker.ts\`.
Delete this file once done.
`;

export default async function (api) {
  const path = 'src/worker.ts';
  let source;
  try {
    source = (await api.read(path)).replace(/\r\n/g, '\n');
  } catch {
    api.log('src/worker.ts: not found, nothing to do');
    return;
  }
  if (/refreshExchangeRatesOf\(app, \(\) =>/.test(source)) {
    api.log('src/worker.ts: already refreshes the exchange rates');
    return;
  }
  let composition = '';
  try {
    composition = await api.read('app/plugins.generated.ts');
  } catch {
    // no composition yet: the job gets null instead of hostCurrencies
  }
  const withHost = /export const hostCurrencies\b/.test(composition);
  if (KNOWN.has(createHash('sha256').update(source).digest('hex'))) {
    await api.write(path, workerSource(withHost));
    api.log('src/worker.ts: replaced with the 0.1.18 template (it had no local changes)');
    return;
  }
  const patched = patchWorker(source, withHost);
  if (patched !== null) {
    await api.write(path, patched);
    api.log('src/worker.ts: patched (your own jobs are kept): the daily cron refreshes the exchange rates');
    return;
  }
  await api.write('UPGRADE-0.1.18.md', NOTE(withHost));
  api.log('src/worker.ts: has local changes it cannot patch; see UPGRADE-0.1.18.md');
}
