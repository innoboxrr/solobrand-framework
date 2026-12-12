/**
 * The tool table: name, JSON-schema input, handler. The stdio server
 * (`server.ts`) registers these; SoloBrand's remote MCP can import `TOOLS`
 * and register the same handlers with its own context.
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { posix, win32 } from 'node:path';
import { z } from 'zod';
import {
  audit,
  generate,
  guard,
  parseSpec,
  readSpec,
  validateSpec,
  verify,
  type CheckFinding,
  type FileSystem,
} from '@solobrand/generator';
import { TOOL_NAMES, type KnowledgeEntry, type ToolName } from './index.js';
import { inLocale, type Locale } from './knowledge.js';
import { t, type McpMessageKey } from './messages.js';
import { Bm25Index, snippet } from './search.js';

export interface ToolContext {
  /** The app directory the checks and the generator run against. */
  readonly cwd: string;
  readonly fs: FileSystem;
  readonly knowledge: readonly KnowledgeEntry[];
  /** Locale used when a call does not pass one. */
  readonly locale?: Locale;
  /**
   * Canonical path of an existing file (`null` if missing). When given, paths
   * the tools read are re-checked after resolving symlinks.
   */
  readonly realpath?: (path: string) => Promise<string | null>;
}

export interface ToolResult {
  readonly text: string;
  readonly isError?: boolean;
}

/** A JSON Schema object for a tool's arguments (what MCP's `tools/list` sends). */
export interface JsonSchemaObject {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly required?: readonly string[];
  readonly additionalProperties: false;
}

export interface ToolDefinition {
  readonly name: ToolName;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  readonly annotations: { readonly readOnlyHint: boolean; readonly destructiveHint: boolean; readonly idempotentHint: boolean; readonly openWorldHint: false };
  handler(args: unknown, ctx: ToolContext): Promise<ToolResult>;
}

const LOCALE_PROP = { type: 'string', enum: ['es', 'en'], description: 'Language of the answer (default: en).' } as const;
const localeArg = z.enum(['es', 'en']).optional();

/** Most items a list in an answer shows before "…and N more". */
export const LIST_LIMIT = 40;

function list(locale: Locale, items: readonly string[], bullet = '- '): string[] {
  if (items.length === 0) return [`  ${t(locale, 'mcp.none')}`];
  const shown = items.slice(0, LIST_LIMIT).map((i) => `${bullet}${i}`);
  if (items.length > LIST_LIMIT) shown.push(t(locale, 'mcp.more', { count: items.length - LIST_LIMIT }));
  return shown;
}

function describeZodError(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

type Handler<A> = (args: A, ctx: ToolContext, locale: Locale) => Promise<ToolResult>;

function define<S extends z.ZodTypeAny>(
  def: Omit<ToolDefinition, 'handler'> & { readonly args: S; readonly run: Handler<z.infer<S>> },
): ToolDefinition {
  const { args, run, ...rest } = def;
  return {
    ...rest,
    async handler(raw, ctx) {
      const parsed = args.safeParse(raw ?? {});
      const fallback = ctx.locale ?? 'en';
      if (!parsed.success) return { text: t(fallback, 'mcp.args.invalid', { details: describeZodError(parsed.error) }), isError: true };
      const data = parsed.data as z.infer<S> & { locale?: Locale };
      return run(data, ctx, data.locale ?? fallback);
    },
  };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

// ── Knowledge helpers ──────────────────────────────────────────────────

const RECIPE_DIRS = ['recipes', 'recetas', 'guides', 'guias'];
const PITFALL_DIRS = ['pitfalls', 'trampas', 'errores'];

function inSection(entry: KnowledgeEntry, dirs: readonly string[]): boolean {
  return dirs.some((d) => entry.id === d || entry.id.startsWith(`${d}/`) || entry.id.includes(`/${d}/`));
}

export function slug(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function leaf(entry: KnowledgeEntry): string {
  return entry.id.split('/').pop() as string;
}

/** Exact id/leaf, then a slug or tag containing the query, then BM25. */
function findEntries(entries: readonly KnowledgeEntry[], query: string, many: boolean): KnowledgeEntry[] {
  const q = slug(query);
  if (q === '') return [];
  const exact = entries.filter((e) => slug(e.id) === q || slug(leaf(e)) === q);
  if (exact.length > 0) return many ? exact : exact.slice(0, 1);
  const partial = entries.filter((e) => slug(leaf(e)).includes(q) || e.tags.some((tag) => slug(tag) === q));
  if (partial.length > 0) return many ? partial : partial.slice(0, 1);
  const hits = new Bm25Index(entries).search(query, many ? 3 : 1);
  return hits.map((h) => h.entry);
}

function catalog(entries: readonly KnowledgeEntry[]): string[] {
  return entries.map((e) => `${leaf(e)} — ${e.title}`);
}

function render(entry: KnowledgeEntry): string {
  return `<!-- ${entry.id} (${entry.locale}) -->\n${entry.body}`;
}

// ── Path safety ────────────────────────────────────────────────────────

type PathApi = typeof posix;

/**
 * The path semantics of an app root: win32 for `C:\…`, `\\server\share` or any
 * backslash, POSIX otherwise. Chosen from the root, not the host OS, so a
 * POSIX root (an in-memory app, a remote R2 app) behaves the same everywhere
 * and a real Windows cwd gets Windows rules (drives, case, `\\`).
 */
export function pathApi(root: string): PathApi {
  return /^[A-Za-z]:/.test(root) || root.includes('\\') ? win32 : posix;
}

/** Whether `abs` is `root` or below it (both absolute, same flavor). */
export function isInside(root: string, abs: string, p: PathApi = pathApi(root)): boolean {
  const rel = p.relative(p.resolve(root), p.resolve(abs));
  return rel === '' || (!p.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${p.sep}`));
}

/** Resolves `path` inside `root`; `null` when it would escape it (lexically). */
export function insideRoot(root: string, path: string): string | null {
  if (path.includes('\0')) return null;
  const p = pathApi(root);
  const abs = p.resolve(p.resolve(root), path);
  return isInside(root, abs, p) ? abs : null;
}

/**
 * `insideRoot`, then the same check on real paths (symlinks resolved) when the
 * context can resolve them: a link inside the app pointing outside is refused.
 * A missing file passes (reading it gives "missing", nothing leaks).
 */
export async function resolveInside(ctx: ToolContext, path: string): Promise<string | null> {
  const abs = insideRoot(ctx.cwd, path);
  if (abs === null || ctx.realpath === undefined) return abs;
  const real = await ctx.realpath(abs);
  if (real === null) return abs;
  const realRoot = (await ctx.realpath(ctx.cwd)) ?? ctx.cwd;
  return isInside(realRoot, real, pathApi(realRoot)) ? real : null;
}

/** The path of a write the file system refused because a link leads outside the app (SEC-019), by name: any FS may throw it. */
function outsideRootPath(e: unknown): string | null {
  if (!(e instanceof Error) || e.name !== 'OutsideRootError') return null;
  const path = (e as Error & { path?: unknown }).path;
  return typeof path === 'string' ? path : null;
}

// ── Checks ─────────────────────────────────────────────────────────────

function formatFinding(f: CheckFinding): string {
  return `${f.kind} ${f.path}${f.line === undefined ? '' : `:${f.line}`} — ${f.message}`;
}

const CHECK_HINTS: Readonly<Record<'verify' | 'guard' | 'audit', McpMessageKey>> = {
  verify: 'mcp.check.hint.verify',
  guard: 'mcp.check.hint.guard',
  audit: 'mcp.check.hint.audit',
};

function checkTool(name: 'verify' | 'guard' | 'audit', description: string, run: (fs: FileSystem, root: string) => Promise<CheckFinding[]>): ToolDefinition {
  return define({
    name,
    title: name,
    description,
    inputSchema: { type: 'object', properties: { locale: LOCALE_PROP }, additionalProperties: false },
    annotations: READ_ONLY,
    args: z.object({ locale: localeArg }).strict(),
    async run(_args, ctx, locale) {
      let findings: CheckFinding[];
      try {
        findings = await run(ctx.fs, ctx.cwd);
      } catch (e) {
        return { text: t(locale, 'mcp.check.failed', { check: name, message: e instanceof Error ? e.message : String(e) }), isError: true };
      }
      if (findings.length === 0) return { text: t(locale, 'mcp.check.clean', { check: name }) };
      return {
        text: [t(locale, 'mcp.check.findings', { check: name, count: findings.length }), ...list(locale, findings.map(formatFinding)), '', t(locale, CHECK_HINTS[name])].join('\n'),
        isError: true,
      };
    },
  });
}

// ── Packages ───────────────────────────────────────────────────────────

export interface InstalledPackage {
  readonly name: string;
  readonly version: string;
  readonly description: string;
}

/** `@solobrand/*` packages visible from `cwd` (its node_modules and its ancestors', nearest wins). */
export async function installedPackages(fs: FileSystem, cwd: string): Promise<InstalledPackage[]> {
  const found = new Map<string, InstalledPackage>();
  const { join, resolve, dirname } = pathApi(cwd);
  let dir = resolve(cwd);
  for (;;) {
    const scope = join(dir, 'node_modules', '@solobrand');
    const files = await fs.list(scope);
    const names = [...new Set(files.filter((f) => /^[^/]+\/package\.json$/.test(f)).map((f) => f.split('/')[0] as string))];
    for (const name of names.sort()) {
      const full = `@solobrand/${name}`;
      if (found.has(full)) continue;
      const text = await fs.read(join(scope, name, 'package.json'));
      if (text === null) continue;
      try {
        const pkg = JSON.parse(text) as { version?: unknown; description?: unknown };
        found.set(full, {
          name: full,
          version: typeof pkg.version === 'string' ? pkg.version : '?',
          description: typeof pkg.description === 'string' ? pkg.description : '',
        });
      } catch {
        found.set(full, { name: full, version: '?', description: '' });
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return [...found.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

// ── The table ──────────────────────────────────────────────────────────

const require = createRequire(import.meta.url);

/** Path of app.schema.json in the installed @solobrand/generator. */
export function schemaPath(): string {
  return require.resolve('@solobrand/generator/schema/app.schema.json');
}

export const TOOLS: readonly ToolDefinition[] = [
  define({
    name: 'framework_overview',
    title: 'Framework overview and rules',
    description: 'What SoloBrand is and the rules an assistant must follow (write only in huecos, change app.json then regenerate, never edit framework files, run verify/guard/audit). Call this first.',
    inputSchema: { type: 'object', properties: { locale: LOCALE_PROP }, additionalProperties: false },
    annotations: READ_ONLY,
    args: z.object({ locale: localeArg }).strict(),
    async run(_args, ctx, locale) {
      const entries = inLocale(ctx.knowledge, locale);
      const rules: McpMessageKey[] = ['mcp.overview.rule.huecos', 'mcp.overview.rule.spec', 'mcp.overview.rule.framework', 'mcp.overview.rule.checks', 'mcp.overview.rule.security'];
      return {
        text: [
          `# ${t(locale, 'mcp.overview.title')}`,
          '',
          t(locale, 'mcp.overview.what'),
          '',
          t(locale, 'mcp.overview.rules'),
          ...rules.map((k, i) => `${i + 1}. ${t(locale, k)}`),
          '',
          t(locale, 'mcp.overview.recipes'),
          ...list(locale, catalog(entries.filter((e) => inSection(e, RECIPE_DIRS)))),
          '',
          t(locale, 'mcp.overview.pitfalls'),
          ...list(locale, catalog(entries.filter((e) => inSection(e, PITFALL_DIRS)))),
        ].join('\n'),
      };
    },
  }),
  define({
    name: 'framework_recipe',
    title: 'Recipe',
    description: 'A step-by-step recipe from the docs for a topic (e.g. "add-model", "api-tokens", "file-uploads", "crm-events"). Unknown topic: lists the available ones.',
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string', minLength: 1, maxLength: 200, description: 'Recipe id or a few words.' }, locale: LOCALE_PROP },
      required: ['topic'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    args: z.object({ topic: z.string().min(1).max(200), locale: localeArg }).strict(),
    async run({ topic }, ctx, locale) {
      const recipes = inLocale(ctx.knowledge, locale).filter((e) => inSection(e, RECIPE_DIRS));
      const [hit] = findEntries(recipes, topic, false);
      if (hit === undefined) return { text: [t(locale, 'mcp.recipe.not_found', { topic }), ...list(locale, catalog(recipes))].join('\n'), isError: true };
      return { text: render(hit) };
    },
  }),
  define({
    name: 'framework_pitfalls',
    title: 'Pitfalls',
    description: 'Known mistakes and how to avoid them, by area (e.g. "auth", "huecos", "d1", "workers", "policies"). Without an area: the list of areas.',
    inputSchema: {
      type: 'object',
      properties: { area: { type: 'string', maxLength: 200, description: 'Area, e.g. auth, huecos, d1, workers.' }, locale: LOCALE_PROP },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    args: z.object({ area: z.string().max(200).optional(), locale: localeArg }).strict(),
    async run({ area }, ctx, locale) {
      const pitfalls = inLocale(ctx.knowledge, locale).filter((e) => inSection(e, PITFALL_DIRS));
      if (area === undefined || area.trim() === '') return { text: [t(locale, 'mcp.pitfalls.all'), ...list(locale, catalog(pitfalls))].join('\n') };
      const hits = findEntries(pitfalls, area, true);
      if (hits.length === 0) return { text: [t(locale, 'mcp.pitfalls.not_found', { area }), ...list(locale, catalog(pitfalls))].join('\n'), isError: true };
      return { text: hits.map(render).join('\n\n---\n\n') };
    },
  }),
  define({
    name: 'spec_schema',
    title: 'app.json JSON Schema',
    description: 'The JSON Schema of app.json (models, fields, policies, events, auth). Read it before editing app.json.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
    args: z.object({}).strict(),
    async run() {
      return { text: await readFile(schemaPath(), 'utf8') };
    },
  }),
  define({
    name: 'spec_validate',
    title: 'Validate app.json',
    description: 'Validates an app.json: the `spec` argument (JSON text or object), else the file at `path`, else ./app.json of the app. Lists every problem with its JSON path.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: { type: ['string', 'object'], description: 'The app.json content (text or object).' },
        path: { type: 'string', maxLength: 1024, description: 'Path to an app.json inside the app directory.' },
        locale: LOCALE_PROP,
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    args: z.object({ spec: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(), path: z.string().max(1024).optional(), locale: localeArg }).strict(),
    async run({ spec, path }, ctx, locale) {
      let value: unknown = spec;
      if (value === undefined) {
        const rel = path ?? 'app.json';
        const abs = await resolveInside(ctx, rel);
        if (abs === null) return { text: t(locale, 'mcp.path.outside', { path: rel }), isError: true };
        const text = await ctx.fs.read(abs);
        if (text === null) return { text: t(locale, 'mcp.spec.missing', { path: rel }), isError: true };
        value = text;
      }
      if (typeof value === 'string') {
        try {
          value = JSON.parse(value) as unknown;
        } catch {
          return { text: t(locale, 'mcp.spec.not_json'), isError: true };
        }
      }
      const parsed = parseSpec(value);
      if (parsed.ok) return { text: t(locale, 'mcp.spec.valid', { app: parsed.value.app, models: Object.keys(parsed.value.models).length }) };
      // The error carries keys only; validateSpec gives each issue's path and English message.
      const issues = validateSpec(value);
      const lines = issues.length > 0 ? issues.map((i) => `${i.path}: ${i.message} [${i.key}]`) : [parsed.error.messageKey];
      return { text: [t(locale, 'mcp.spec.invalid', { count: lines.length }), ...list(locale, lines)].join('\n'), isError: true };
    },
  }),
  define({
    name: 'generate',
    title: 'Generate from app.json',
    description: 'Runs the generator on ./app.json. Dry run by default (says what would change); pass write: true to write the files. Huecos are preserved.',
    inputSchema: {
      type: 'object',
      properties: { write: { type: 'boolean', description: 'Apply the changes (default false: dry run).' }, locale: LOCALE_PROP },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    args: z.object({ write: z.boolean().optional(), locale: localeArg }).strict(),
    async run({ write }, ctx, locale) {
      const dryRun = write !== true;
      const spec = await readSpec(ctx.fs, ctx.cwd);
      if (!spec.ok) return { text: [t(locale, 'mcp.spec.invalid', { count: spec.findings.length }), ...list(locale, spec.findings.map(formatFinding))].join('\n'), isError: true };
      let report;
      try {
        report = await generate(spec.spec, ctx.fs, { root: ctx.cwd, dryRun });
      } catch (e) {
        const outside = outsideRootPath(e);
        if (outside !== null) return { text: t(locale, 'mcp.generate.outside_root', { path: outside }), isError: true };
        return { text: t(locale, 'mcp.generate.failed', { message: e instanceof Error ? e.message : String(e) }), isError: true };
      }
      if (report.refused.length > 0) {
        return { text: [t(locale, 'mcp.generate.refused', { count: report.refused.length }), ...list(locale, report.refused.map(formatFinding))].join('\n'), isError: true };
      }
      const lines = [
        t(locale, dryRun ? 'mcp.generate.dry_run' : 'mcp.generate.applied'),
        t(locale, dryRun ? 'mcp.generate.would_write' : 'mcp.generate.written', { count: report.written.length }),
        ...list(locale, report.written),
        t(locale, 'mcp.generate.unchanged', { count: report.unchanged.length }),
        t(locale, 'mcp.generate.skipped', { count: report.skipped.length }),
      ];
      if (report.orphans.length > 0) lines.push(t(locale, 'mcp.generate.orphans', { count: report.orphans.length }), ...list(locale, report.orphans.map((o) => `${o.path} #${o.name}`)));
      if (report.obsolete.length > 0) lines.push(t(locale, 'mcp.generate.obsolete', { count: report.obsolete.length }), ...list(locale, report.obsolete));
      return { text: lines.join('\n') };
    },
  }),
  checkTool('verify', 'Checks that the app is in sync with app.json: every generated file present, nothing stale. Run after changing app.json.', verify),
  checkTool('guard', 'Checks that nothing generated was edited outside a hueco. Run before finishing any change.', guard),
  checkTool('audit', 'Finds routes, requests and policies that are neither generated nor marked `// @a-mano`.', audit),
  define({
    name: 'docs_search',
    title: 'Search the docs',
    description: 'Full-text search (BM25) over the framework docs, recipes and pitfalls, in Spanish or English.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', minLength: 1, maxLength: 500 },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Results (default 5).' },
        locale: LOCALE_PROP,
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    args: z.object({ query: z.string().min(1).max(500), limit: z.number().int().min(1).max(20).optional(), locale: localeArg }).strict(),
    async run({ query, limit }, ctx, locale) {
      // Search everything (a Spanish query may only hit Spanish pages), then prefer the asked locale on ties.
      const hits = new Bm25Index(ctx.knowledge).search(query, (limit ?? 5) * 2);
      const byId = new Map<string, (typeof hits)[number]>();
      for (const h of hits) {
        const prev = byId.get(h.entry.id);
        if (prev === undefined || (prev.entry.locale !== locale && h.entry.locale === locale)) byId.set(h.entry.id, h);
      }
      const top = [...byId.values()].sort((a, b) => b.score - a.score).slice(0, limit ?? 5);
      if (top.length === 0) return { text: t(locale, 'mcp.search.empty', { query }) };
      return {
        text: [
          t(locale, 'mcp.search.results', { count: top.length, query }),
          ...top.map((h) => `- ${h.entry.id} (${h.entry.locale}) — ${h.entry.title}\n  ${snippet(h.entry.body, query)}`),
        ].join('\n'),
      };
    },
  }),
  define({
    name: 'package_list',
    title: 'Installed @solobrand packages',
    description: 'The @solobrand/* packages installed in the app, with versions and what each does.',
    inputSchema: { type: 'object', properties: { locale: LOCALE_PROP }, additionalProperties: false },
    annotations: READ_ONLY,
    args: z.object({ locale: localeArg }).strict(),
    async run(_args, ctx, locale) {
      const pkgs = await installedPackages(ctx.fs, ctx.cwd);
      if (pkgs.length === 0) return { text: t(locale, 'mcp.packages.none', { cwd: ctx.cwd }) };
      return { text: [t(locale, 'mcp.packages.title'), ...pkgs.map((p) => `- ${p.name}@${p.version} — ${p.description}`)].join('\n') };
    },
  }),
];

/** The table by name. */
export const TOOLS_BY_NAME: ReadonlyMap<ToolName, ToolDefinition> = new Map(TOOLS.map((tool) => [tool.name, tool]));

/** Calls a tool by name (unknown names are an error result, never a throw). */
export async function callTool(name: string, args: unknown, ctx: ToolContext): Promise<ToolResult> {
  const tool = (TOOL_NAMES as readonly string[]).includes(name) ? TOOLS_BY_NAME.get(name as ToolName) : undefined;
  if (tool === undefined) return { text: t(ctx.locale ?? 'en', 'mcp.tool.unknown', { name }), isError: true };
  return tool.handler(args, ctx);
}
