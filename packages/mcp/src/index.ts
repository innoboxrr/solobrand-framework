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
