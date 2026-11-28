import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { memoryFileSystem } from '@solobrand/generator';
import { TOOL_NAMES } from './index.js';
import { createServer, SERVER_NAME, startServer } from './server.js';

async function connect(server: Awaited<ReturnType<typeof startServer>> | ReturnType<typeof createServer>, client: Client, clientSide: InMemoryTransport) {
  await client.connect(clientSide);
  return server;
}

describe('the MCP server', () => {
  it('lists exactly the tools with their JSON schemas and answers a call over MCP', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = createServer({ cwd: '/app', fs: memoryFileSystem(), knowledge: [] });
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '0' });
    await connect(server, client, clientSide);
    expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
    expect(client.getInstructions()).toContain('huecos');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);
    const recipe = tools.find((t) => t.name === 'framework_recipe');
    expect(recipe?.inputSchema.required).toEqual(['topic']);
    expect(recipe?.annotations?.readOnlyHint).toBe(true);
    const overview = await client.callTool({ name: 'framework_overview', arguments: { locale: 'es' } });
    expect(overview.isError).toBe(false);
    expect(JSON.stringify(overview.content)).toContain('Reglas');
    const bad = await client.callTool({ name: 'verify' });
    expect(bad.isError).toBe(true);
    const unknown = await client.callTool({ name: 'rm_rf', arguments: {} });
    expect(unknown.isError).toBe(true);
    await client.close();
  });

  it('startServer loads the knowledge and serves on the given transport', async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const server = await startServer({ cwd: '/nowhere', locale: 'es', transport: serverSide });
    const client = new Client({ name: 'test', version: '0' });
    await connect(server, client, clientSide);
    const r = await client.callTool({ name: 'framework_recipe', arguments: { topic: 'huecos' } });
    expect(JSON.stringify(r.content)).toContain('@fin-hueco');
    const none = await client.callTool({ name: 'package_list', arguments: {} });
    expect(JSON.stringify(none.content)).toContain('No hay paquetes');
    // spec_validate goes through the server's realpath (a missing file reads as missing).
    const missing = await client.callTool({ name: 'spec_validate', arguments: {} });
    expect(JSON.stringify(missing.content)).toContain('No hay app.json');
    await client.close();
    const plain = await startServer({ transport: InMemoryTransport.createLinkedPair()[1] });
    await plain.close();
  });
});
