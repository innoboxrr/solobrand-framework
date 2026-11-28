/** The stdio MCP server: registers the tool table on the official SDK's low-level Server. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { loadKnowledge, type Locale } from './knowledge.js';
import { nodeFileSystem } from './node-fs.js';
import { TOOLS, callTool, type ToolContext } from './tools.js';

export const SERVER_NAME = 'solobrand-mcp';
export const SERVER_VERSION = '0.0.0';

export const SERVER_INSTRUCTIONS =
  'SoloBrand development MCP. Call framework_overview first. Business logic goes only inside huecos; change app.json and run generate instead of hand-writing generated code; never edit framework files; run verify, guard and audit before finishing.';

/** A Server with every tool registered against `ctx`. Connect it to any transport. */
export function createServer(ctx: ToolContext): Server {
  const server = new Server({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} }, instructions: SERVER_INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, () =>
    Promise.resolve({
      tools: TOOLS.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: structuredClone(tool.inputSchema) as unknown as { type: 'object'; [key: string]: unknown },
        annotations: { title: tool.title, ...tool.annotations },
      })),
    }),
  );
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const result = await callTool(request.params.name, request.params.arguments ?? {}, ctx);
    return { content: [{ type: 'text' as const, text: result.text }], isError: result.isError === true };
  });
  return server;
}

export interface StartOptions {
  readonly cwd?: string;
  readonly locale?: Locale;
  readonly knowledgeDirs?: readonly string[];
  readonly transport?: Transport;
}

/** Loads the knowledge and serves over stdio (or the given transport). */
export async function startServer(options: StartOptions = {}): Promise<Server> {
  const knowledge = await loadKnowledge(options.knowledgeDirs);
  const fs = nodeFileSystem();
  const ctx: ToolContext = { cwd: options.cwd ?? process.cwd(), fs, realpath: (p) => fs.realpath(p), knowledge, ...(options.locale ? { locale: options.locale } : {}) };
  const server = createServer(ctx);
  await server.connect(options.transport ?? new StdioServerTransport());
  return server;
}
