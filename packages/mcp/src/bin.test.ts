import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ROOT } from './knowledge.js';

const BIN = join(PACKAGE_ROOT, 'dist', 'bin.js');

// End to end over real stdio, against the built binary (`npm run build` first).
describe.skipIf(!existsSync(BIN))('solobrand-mcp binary', () => {
  it('speaks MCP over stdio and runs the checks against SOLOBRAND_APP_DIR', async () => {
    const app = mkdtempSync(join(tmpdir(), 'sb-app-'));
    writeFileSync(join(app, 'app.json'), JSON.stringify({ app: 'demo', models: { Nota: { fields: { texto: 'string' } } } }));
    const transport = new StdioClientTransport({ command: process.execPath, args: [BIN], env: { ...getDefaultEnvironment(), SOLOBRAND_APP_DIR: app, SOLOBRAND_LOCALE: 'es' }, stderr: 'pipe' });
    const client = new Client({ name: 'e2e', version: '0' });
    await client.connect(transport);
    expect((await client.listTools()).tools).toHaveLength(11);
    const valid = await client.callTool({ name: 'spec_validate', arguments: {} });
    expect(JSON.stringify(valid.content)).toContain('es válido');
    const dry = await client.callTool({ name: 'generate', arguments: {} });
    expect(JSON.stringify(dry.content)).toContain('Simulación');
    expect(existsSync(join(app, '.solobrand', 'manifest.json'))).toBe(false);
    await client.callTool({ name: 'generate', arguments: { write: true } });
    expect(existsSync(join(app, '.solobrand', 'manifest.json'))).toBe(true);
    const guard = await client.callTool({ name: 'guard', arguments: {} });
    expect(guard.isError).toBe(false);
    await client.close();
  }, 20000);
});
