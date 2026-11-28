/**
 * @solobrand/mcp — public contracts (FROZEN by F0). Implemented by F7 (P24-62).
 *
 * The DEVELOPMENT MCP (stdio, runs next to the code). Knowledge comes from the
 * same Markdown as the documentation site (docs/), so the MCP and the docs never
 * disagree. Operating hosted apps (deploy, logs, DB, secrets) is SoloBrand's
 * remote MCP (P24-22).
 */
export interface KnowledgeEntry {
  readonly id: string; // 'recipes/auth-api-tokens'
  readonly title: string;
  readonly locale: 'es' | 'en';
  readonly body: string; // Markdown
  readonly tags: readonly string[];
}

export const TOOL_NAMES = [
  'framework_overview',
  'framework_recipe',
  'framework_pitfalls',
  'spec_schema',
  'spec_validate',
  'generate',
  'verify',
  'guard',
  'audit',
  'docs_search',
  'package_list',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

// ── Implementation (F7) ────────────────────────────────────────────────
export {
  TOOLS,
  TOOLS_BY_NAME,
  callTool,
  installedPackages,
  insideRoot,
  isInside,
  pathApi,
  resolveInside,
  schemaPath,
  slug,
  LIST_LIMIT,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
  type JsonSchemaObject,
  type InstalledPackage,
} from './tools.js';
export { loadKnowledge, parseEntry, splitSections, expandSections, SECTIONED_PAGES, splitFrontMatter, inLocale, defaultKnowledgeDirs, PACKAGE_ROOT, LOCALES, type Locale } from './knowledge.js';
export { Bm25Index, tokenize, snippet, type SearchHit } from './search.js';
export { mcpMessages, t, type McpMessageKey } from './messages.js';
export { nodeFileSystem, confinedPath, OutsideRootError, SKIPPED_DIRS, type NodeFileSystem } from './node-fs.js';
export { createServer, startServer, SERVER_NAME, SERVER_VERSION, SERVER_INSTRUCTIONS, type StartOptions } from './server.js';
