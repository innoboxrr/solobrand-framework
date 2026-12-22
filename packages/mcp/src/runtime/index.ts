/**
 * @solobrand/mcp/runtime — the app's own MCP (door B, A6), for the app's Worker. No Node, no SDK:
 * WebCrypto, fetch and the app's D1 only. The development MCP (stdio) is the package's main entry.
 */
export {
  appMcp,
  mcpCapability,
  audienceOf,
  teamMember,
  MCP_TEAM_ABILITY,
  MCP_ENDPOINT,
  MCP_MAX_BODY,
  MCP_RATE_PER_MINUTE,
  MCP_TOOLS_TTL_MS,
  MCP_VERSION,
  type AppMcp,
  type AppMcpOptions,
  type McpCapability,
} from './server.js';
export {
  MCP_AUDIENCES,
  MCP_OFF,
  MCP_SETTINGS_TABLE,
  ensureMcpTables,
  mcpReadiness,
  mcpSwitch,
  setMcpAudience,
  type McpAudience,
  type McpReadiness,
  type McpSwitch,
} from './settings.js';
export { MCP_MODERN_VERSION, MCP_PROTOCOL_VERSIONS, MCP_SUPPORTED_VERSIONS } from './protocol.js';
export { MCP_RESERVED_ARGUMENTS, fieldSchema, offerable, toolOf, type JsonSchema, type McpTool } from './tools.js';
export { MCP_SETTINGS_GET, MCP_SETTINGS_SET, mcpSettingsOperations, type McpServes, type McpSettings } from './operations.js';
export { OAUTH_PATHS, OAUTH_REGISTRATIONS, type McpOAuth, type McpOAuthOptions } from './oauth.js';
